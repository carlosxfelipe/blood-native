import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { bloodFiles, webAssetFiles } from './project.mjs'
import { tabIcon } from './web.mjs'

const LIMIT = 30_000_000
const NAME = /^(src\/([\w-]+\/)*[\w-]+\.blood|assets\/([\w @-][\w .@-]*\/)*[\w @-][\w .@-]*\.(png|jpe?g|webp|gif)|index\.js)$/i

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

export function packSource(project) {
  const { root, app } = project
  const manifest = readJson(join(root, 'package.json'))
  const files = {}
  const add = (name, path) => { files[name] = readFileSync(path).toString('base64') }
  for (const path of bloodFiles(app)) add(`src/${relative(app, path).split(sep).join('/')}`, path)
  for (const name of webAssetFiles(project)) add(`assets/${name}`, join(root, 'assets', name))
  const icon = tabIcon(project)
  if (icon?.file === 'icon.png') files['assets/icon.png'] = icon.bytes.toString('base64')
  const main = join(root, manifest.main ?? 'index.js')
  if (existsSync(main)) add('index.js', main)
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
  const text = await response.text()
  if (text.length > LIMIT) throw new Error(`The code at ${address} is too large.`)
  let source
  try {
    source = JSON.parse(text)
  } catch {
    throw missing
  }
  if (source?.version !== 1 || typeof source.files !== 'object' || !source.files?.['src/main.blood']) throw missing
  for (const [name, data] of Object.entries(source.files)) {
    if (!NAME.test(name) || typeof data !== 'string') throw new Error(`The code at ${address} has a file that an app doesn't have: ${JSON.stringify(name)}. Nothing was written.`)
  }
  return source
}

export function unpackSource(folder, { files, dependencies }, say) {
  rmSync(join(folder, 'src'), { recursive: true, force: true })
  for (const [name, data] of Object.entries(files)) {
    const path = join(folder, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, Buffer.from(data, 'base64'))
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
