import { spawn } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { stripVTControlCharacters } from 'node:util'

const APPS: Record<string, { file: string; text: string }> = {
  tour: { file: 'src/home.blood', text: '"Explore demos"' },
  counter: { file: 'src/main.blood', text: '"More"' },
}

const REPORTER = `
import { stats } from 'blood-native'
let last = null
let broken = false
const report = (what) => console.log('SAVE ' + what)
setInterval(() => {
  const now = stats()
  if (!now) {
    if (last && !broken) report('error')
    broken = !!last
    return
  }
  if (!now.steps) return
  const hash = now.sourceHash
  if (!hash || (!broken && last === hash)) return
  last = hash
  broken = false
  report('drawn ' + hash + ' ' + now.engine + ' ' + now.reload)
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (stats()?.sourceHash === hash) report('frame ' + hash)
  }))
}, 10)
`

const METRO = `
const { resolve } = require('node:path')
const config = require('./metro.app.config.js')
config.watchFolders = [...(config.watchFolders ?? []), resolve(__dirname, '../../..')]
module.exports = config
`

const [name = 'tour', saves = '10', ...expoArgs] = process.argv.slice(2)
const app = APPS[name]
if (!app || !(Number(saves) > 0)) throw new Error(`Use: npm run save -- <${Object.keys(APPS).join('|')}> <saves> [options of expo start]`)

const root = pathToFileURL(mkdtempSync(fileURLToPath(new URL('save-app-', import.meta.url))) + '/')
const inApp = (path: string) => new URL(path, root)
process.on('exit', () => rmSync(root, { recursive: true, force: true }))
cpSync(new URL(`../${name}/`, import.meta.url), root, {
  recursive: true,
  filter: (from) => !/[\\/](node_modules|\.expo|\.blood-native|ios|android)$/.test(from),
})
renameSync(inApp('metro.config.js'), inApp('metro.app.config.js'))
writeFileSync(inApp('metro.config.js'), METRO)
const entry = JSON.parse(readFileSync(inApp('package.json'), 'utf8')).main
const manifest = JSON.parse(readFileSync(inApp('package.json'), 'utf8'))
writeFileSync(inApp('package.json'), JSON.stringify({ ...manifest, main: 'save.js' }))
writeFileSync(inApp('save.js'), `import '${entry.startsWith('.') || !entry.endsWith('.js') ? entry : `./${entry}`}'\n${REPORTER}`)

const source = readFileSync(inApp(app.file), 'utf8')
if (!source.includes(app.text)) throw new Error(`${app.file} has no ${app.text}`)
const session = Date.now().toString(36)
const edited = (n: number) => source.replace(app.text, `"Save ${n} ${session}"`)

let output = ''
const cli = createRequire(import.meta.url).resolve('expo/bin/cli')
const expo = spawn(process.execPath, [cli, 'start', ...expoArgs], { cwd: root, env: { ...process.env, BLOOD_SAVE_BENCH: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
for (const stream of [expo.stdout, expo.stderr]) {
  stream.setEncoding('utf8')
  stream.on('data', (part) => (output += stripVTControlCharacters(part)))
}
process.on('exit', () => expo.kill())
process.on('SIGINT', () => process.exit(1))

async function next(look: RegExp, from: number, seconds = 300) {
  const until = performance.now() + seconds * 1000
  while (performance.now() < until) {
    const found = look.exec(output.slice(from))
    if (found) return { found, at: performance.now() }
    if (expo.exitCode !== null) break
    await new Promise((done) => setTimeout(done, 5))
  }
  throw new Error(`Waited for ${look}. The end of the output:\n${output.slice(-2000)}`)
}

async function save(text: string) {
  const from = output.length
  const began = performance.now()
  writeFileSync(inApp(app.file), text)
  const seconds = (at: number) => (at - began) / 1000
  const built = await next(/SAVE built ([0-9a-f]{16}) ([\d.]+)/, from)
  const hash = built.found[1]
  const drawn = await next(new RegExp('SAVE drawn ' + hash + ' (\\S+) (\\S+)'), from)
  const frame = await next(new RegExp('SAVE frame ' + hash), from)
  return { build: Number(built.found[2]), drawn: seconds(drawn.at), frame: seconds(frame.at), engine: drawn.found[1], state: drawn.found[2] }
}

const row = (label: string, one: Awaited<ReturnType<typeof save>>) =>
  console.log(`${label.padEnd(18)} build ${one.build.toFixed(1).padStart(5)} s   drawn ${one.drawn.toFixed(2).padStart(6)} s   frame ${one.frame.toFixed(2).padStart(6)} s   ${one.engine}, ${one.state}`)
const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)]
const pause = (ms = 1500) => new Promise((done) => setTimeout(done, ms))

console.log(`Starting ${name}. Open it on the phone if it doesn't open by itself.`)
const first = await next(/SAVE frame|could not build[^]*/, 0, 600)
if (first.found[0] !== 'SAVE frame') throw new Error(first.found[0])
await pause(10000)
const all = []
for (let n = 1; n <= Number(saves); n++) {
  const one = await save(edited(n))
  all.push(one)
  row(`save ${n}`, one)
  await pause()
}
const frames = all.map((one) => one.frame)
console.log(`${'middle'.padEnd(18)} build ${middle(all.map((one) => one.build)).toFixed(1).padStart(5)} s   drawn ${middle(all.map((one) => one.drawn)).toFixed(2).padStart(6)} s   frame ${middle(frames).toFixed(2).padStart(6)} s   from ${Math.min(...frames).toFixed(2)} to ${Math.max(...frames).toFixed(2)} s`)

for (let n = 1; n <= 3; n++) {
  const from = output.length
  const began = performance.now()
  writeFileSync(inApp(app.file), `${edited(Number(saves) + n)}\nnot blood\n`)
  const shown = await next(/SAVE error/, from)
  console.log(`${`error ${n}`.padEnd(18)} shown after ${((shown.at - began) / 1000).toFixed(2)} s`)
  await pause()
  row(`save after error ${n}`, await save(edited(Number(saves) + n)))
  await pause()
}
process.exit()
