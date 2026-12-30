import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { buildScript } from '../tools/compile.mjs'
import { openProject, repository, syncProject } from '../tools/project.mjs'
import { openExample } from './open.mts'
import { replay } from '../tools/replay.mjs'

const app = await openExample('template')
const root = mkdtempSync(join(tmpdir(), 'blood-native-step-'))
cpSync(join(repository, 'template'), root, { recursive: true, filter: (path) => !/\.blood(-native)?$/.test(path) || path.startsWith(join(repository, 'template/src')) })

after(() => {
  rmSync(root, { recursive: true, force: true })
  setTimeout(() => process.exit(), 300)
})

test('only a step that takes the runtime replaces the one of the library', () => {
  const project = openProject(root)
  const path = join(root, 'src/step.blood')
  const steps = (source: string) => {
    writeFileSync(path, source)
    return syncProject(project).steps
  }
  assert.equal(steps(`namespace app
fn quote() -> u8 { return '"' }
pub fn step(mut app: native.Runtime<State, Msg>, input: [u8]) { let note = "ok" }
`), true)
  assert.equal(steps(`namespace app
fn label() -> str { "\${if true { "ok" } else { "\\\"" }}" }
pub fn init() -> State { State {} }
pub fn step(mut app: native.Runtime<State, Msg>, input: [u8]) {}
fn suffix() -> str { "end" }
`), true)
  assert.equal(syncProject(project).starts, true)
  assert.equal(steps('namespace app\n'), false)
  assert.equal(steps('namespace app\nlet note = """\npub fn step(mut app: native.Runtime<State, Msg>, input: [u8]) {}\n"""'), false)
  assert.equal(steps('namespace app\n\npub fn step(mut s: State) { s.taps += 1 }\n'), false)
  assert.equal(steps('namespace app\n\n// pub fn step(mut app: native.Runtime<State, Msg>, input: [u8]) {}\n'), false)
  assert.equal(steps('namespace app.other\n\npub fn step(mut app: native.Runtime<u32, u32>, input: [u8]) {}\n'), false)
  assert.equal(steps('namespace app\n\npub fn step(mut app: native.Runtime<u32, u32>, input: [u8]) {}\n'), false)
  assert.equal(steps('namespace app\n\npub fn step(mut app: native.Runtime<app.State, app.Msg>, input: [u8]) {}\n'), true)
  assert.equal(steps('namespace app\n\npub fn step(\n    mut app: native.Runtime<State, Msg>,\n    input: [u8],\n) {}\n'), true)
})

async function build(step: string) {
  writeFileSync(join(root, 'src/step.blood'), step)
  const project = openProject(root)
  const { hash } = syncProject(project)
  await buildScript(project, { hash })
  app.reload(readFileSync(join(project.work, 'app.js'), 'utf8'))
}

test('the step of an app handles a message before the app does', async () => {
  await build(`namespace app

fn on_first(mut s: State, move msg: Msg, mut cmds: native.Cmds<Msg>) {
    s.taps += 10
    on(mut s, move msg, mut cmds)
}

pub fn step(mut app: native.Runtime<State, Msg>, input: [u8]) { app.step(input, draw, on_first) }
`)
  await app.tap('Tap')
  assert.ok(app.says('11'))
  const result = replay(root, { version: 1, steps: [['tap', 'page/tap']], expect: ['page/line/count', '11'] })
  assert.equal(result.status, 'passed')
})

test('a step that keeps a touch to itself sends nothing', async () => {
  await build(`namespace app

pub fn step(mut app: native.Runtime<State, Msg>, input: [u8]) { if app.state.taps == 11 { app.step(input, draw, on) } }
`)
  await app.tap('Tap')
  const texts = app.texts()
  const { steps, operations } = app.stats()!
  await app.tap('Tap')
  assert.deepEqual(app.texts(), texts)
  assert.ok(app.stats()!.steps > steps)
  assert.equal(app.stats()!.operations, operations)
})
