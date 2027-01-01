import { execFile } from 'node:child_process'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { assetFiles } from './project.mjs'
import { androidTools, bloodEnvironment, findBlood, findWasm2js, wasmEnvironment } from './toolchain.mjs'

const run = promisify(execFile)

export class BloodError extends Error {}

const BUSY = /superseded by a newer owner/
const DOWNLOAD = /^blood: downloading toolchain .*/m

export async function blood(project, args, env = process.env) {
  const options = { cwd: project.root, env: bloodEnvironment(project.options.blood, env), maxBuffer: 1 << 26 }
  for (let turn = 1; ; turn++) {
    try {
      const running = run(findBlood(), args, options)
      running.child?.stderr?.on('data', (text) => {
        const line = DOWNLOAD.exec(text)
        if (line) console.error(line[0])
      })
      const { stdout, stderr } = await running
      return stdout + stderr
    } catch (error) {
      const message = tidy(`${error.stdout ?? ''}${error.stderr ?? ''}` || error.message)
      if (!BUSY.test(message) || turn === 20) throw new BloodError(message)
      await new Promise((done) => setTimeout(done, 100 + Math.random() * 200 * turn))
    }
  }
}

function tidy(text) {
  return text
    .split('\n')
    .filter((line) => !/^query-v\d|^listed=/.test(line))
    .join('\n')
    .trim()
}

export async function buildLibrary(project, target, out) {
  if (target !== 'android-arm64') {
    const file = join(out, 'libbloodapp.a')
    await blood(project, ['build', 'bn_host', '--release', '--emit', 'staticlib', '--target', target, '-o', file])
    return file
  }
  const { ndk, clang } = androidTools()
  const file = join(out, 'libbloodapp.so')
  await blood(project, ['build', 'bn_host', '--release', '--emit', 'cdylib', '--target', target, '-o', file], {
    ...process.env,
    ANDROID_NDK_HOME: ndk,
  })
  const bridge = fileURLToPath(new URL('../android/src/main/cpp/bridge.c', import.meta.url))
  await run(clang, [
    '--target=aarch64-linux-android28',
    '-shared',
    '-fPIC',
    '-O2',
    '-Wl,-z,max-page-size=16384',
    bridge,
    `-L${out}`,
    '-lbloodapp',
    '-o',
    join(out, 'libbloodnative.so'),
  ])
  return file
}

const WASM_FEATURES = [
  '--enable-bulk-memory',
  '--enable-bulk-memory-opt',
  '--enable-sign-ext',
  '--enable-nontrapping-float-to-int',
  '--enable-mutable-globals',
  '--enable-multivalue',
  '--enable-reference-types',
]

export async function buildWasm(project, name = 'app.wasm', flags = []) {
  const out = join(project.work, name)
  await blood(
    project,
    ['build', 'bn_host', ...flags, '--emit', 'cdylib', '--target', 'wasm32-unknown-unknown', '-o', out],
    wasmEnvironment(),
  )
  return out
}

export const scriptFile = (project, release) => join(project.work, release ? 'app.release.js' : 'app.js')

export function recentBuilds() {
  const results = new Map()
  let revision = 0
  return {
    changed() { revision++ },
    forSource(hash) {
      const start = revision
      return async (kind, compile) => {
        const key = kind + hash
        if (results.has(key)) {
          const value = results.get(key)
          results.delete(key)
          results.set(key, value)
          return value
        }
        const value = await compile()
        if (start === revision && Buffer.byteLength(value) <= 8 * 1024 * 1024) {
          results.set(key, value)
          if (results.size > 2) results.delete(results.keys().next().value)
        }
        return value
      }
    },
  }
}

export async function buildScript(project, { hash, release = false, wasm = false }, reuse) {
  const parts = [
    `hash: ${JSON.stringify(hash)}`,
    `engine: ${JSON.stringify(project.options.engine)}`,
    `assets: { ${assets(project)} }`,
  ]
  if (wasm) parts.push('wasm: true')
  else if (!release || project.options.engine !== 'native') {
    const body = reuse && !release ? await reuse('js', () => translate(project, false)) : await translate(project, release)
    parts.push(release ? `open: function () {\n${body}\n}` : `code: ${JSON.stringify(body)}`)
  }
  const script = register(`{ ${parts.join(', ')} }`)
  replaceFile(scriptFile(project, release), script)
  return { size: script.length }
}

export function replaceFile(path, text) {
  const next = `${path}.${process.pid}`
  writeFileSync(next, text)
  renameSync(next, path)
}

async function translate(project, release) {
  const [tool, ...first] = findWasm2js()
  const own = `${release ? 'release' : 'app'}.${process.pid}`
  const wasm = join(project.work, `${own}.wasm`)
  const raw = join(project.work, `${own}.raw`)
  try {
    await buildWasm(project, `${own}.wasm`)
    await run(tool, [...first, wasm, ...WASM_FEATURES, release ? '-O3' : '-O1', '-o', raw], { maxBuffer: 1 << 26 })
    const body = readFileSync(raw, 'utf8')
      .replace(/^import \* as env from ['"]env['"];?\s*$/m, 'var env = {};')
      .replace(/^import .*$/gm, '')
      .replace(/^export var (\w+) = (.*);$/gm, 'exports.$1 = $2;')
    return `var exports = {};\n${body}\nreturn exports;`
  } finally {
    rmSync(wasm, { force: true })
    rmSync(raw, { force: true })
  }
}

function assets(project) {
  return assetFiles(project)
    .map((name) => `${JSON.stringify(name)}: require(${JSON.stringify(`../assets/${name}`)})`)
    .join(', ')
}

export function errorModule(message) {
  return register(`{ error: ${JSON.stringify(message)} }`)
}

function register(value) {
  return `var app = ${value};
require('blood-native').run(app);
if (module.hot) module.hot.accept();
module.exports = app;
`
}
