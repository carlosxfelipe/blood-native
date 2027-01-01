import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { bloodFiles, webAssetFiles } from './project.mjs'
import { inside, tabIcon } from './web.mjs'

const LIMIT = 30_000_000
const ASSET_PART = /^[\p{L}\p{M}\p{N}_ @()+-][\p{L}\p{M}\p{N}_ .@()+-]*$/u

function validName(name) {
  if (name === 'index.js' || /^launcher\.(png|jpe?g)$/.test(name)) return true
  if (/^src\/([\w-]+\/)*[\w-]+\.blood$/i.test(name)) return true
  return /^assets\/.+\.(png|jpe?g|webp|gif)$/i.test(name) && name.split('/').every((part) => ASSET_PART.test(part))
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

export function packSource(project) {
  const { root, app } = project
  const descriptor = join(root, 'package.json')
  const manifest = existsSync(descriptor) ? readJson(descriptor) : {}
  const files = {}
  const add = (name, path) => { files[name] = readFileSync(path).toString('base64') }
  for (const path of bloodFiles(app)) add(`src/${relative(app, path).split(sep).join('/')}`, path)
  for (const name of webAssetFiles(project)) add(`assets/${name}`, join(root, 'assets', name))
  const icon = tabIcon(project)
  if (icon) {
    const ext = icon.file.slice(4).toLowerCase()
    const name = ext === '.png' && files['assets/icon.png'] === undefined ? 'assets/icon.png' : 'launcher' + ext
    files[name] = icon.bytes.toString('base64')
  }
  const entryName = manifest.main ?? 'index.js'
  const main = inside(root, entryName)
  if (!main && (typeof entryName !== 'string' || existsSync(resolve(realpathSync(root), entryName)))) {
    throw new Error('Choose a JavaScript entry inside the app before using --copy.')
  }
  if (main) {
    const entry = readFileSync(main, 'utf8')
    if (/\b(?:from|import|require)\s*(?:\(\s*)?['"`]\.{1,2}\//.test(entry)) {
      throw new Error('Bundle local imports into a single JavaScript entry before using --copy.')
    }
    files['index.js'] = Buffer.from(entry).toString('base64')
  }
  for (const name of Object.keys(files)) {
    if (!validName(name)) throw new Error(`Rename ${name} before sharing a copy.`)
  }
  return JSON.stringify({ version: 1, dependencies: Object.keys(manifest.dependencies ?? {}).sort(), files })
}

export async function fetchSource(address) {
  let url
  try {
    url = new URL('source.json', address.endsWith('/') ? address : `${address}/`)
  } catch {
    throw new Error(`--from must be a web address, and is "${address}".`)
  }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('--from must start with https://.')
  const missing = new Error(`${address} has no code to copy. Its author can share it with: blood-native share --copy --publish`)
  const response = await fetch(url).catch((error) => { throw new Error(`${address} did not answer: ${error.cause?.message ?? error.message}`) })
  if (!response.ok) throw missing
  if (!response.body) throw missing
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > LIMIT) throw new Error(`The code at ${address} is too large.`)
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  let source
  try {
    source = JSON.parse(text)
  } catch {
    throw missing
  }
  if (source?.version !== 1 || typeof source.files !== 'object' || !source.files?.['src/main.blood']) throw missing
  for (const [name, data] of Object.entries(source.files)) {
    if (!validName(name) || typeof data !== 'string') throw new Error(`The code at ${address} has a file that an app doesn't have: ${JSON.stringify(name)}. Nothing was written.`)
  }
  if (!source.files['src/package.blood']) throw missing
  return source
}

export function unpackSource(folder, { files, dependencies }, say) {
  rmSync(join(folder, 'src'), { recursive: true, force: true })
  for (const [name, data] of Object.entries(files)) {
    const path = join(folder, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, Buffer.from(data, 'base64'))
  }
  const launcher = Object.keys(files).find(name => name.startsWith('launcher.'))
  if (launcher) {
    const config = join(folder, 'app.json')
    const app = readJson(config)
    app.expo.icon = './' + launcher
    if (app.expo.ios) app.expo.ios.icon = './' + launcher
    writeFileSync(config, `${JSON.stringify(app, null, 2)}\n`)
  }
  const path = join(folder, 'package.json')
  const manifest = readJson(path)
  if (files['index.js']) {
    manifest.main = 'index.js'
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
    say('This app brings its own index.js. Read it before you start the app.')
  }
  const more = (Array.isArray(dependencies) ? dependencies : []).filter((name) => /^(@[\w.-]+\/)?[\w.-]+$/.test(name) && !manifest.dependencies[name])
  if (more.length) say(`The original also uses these packages: ${more.join(', ')}`)
}
