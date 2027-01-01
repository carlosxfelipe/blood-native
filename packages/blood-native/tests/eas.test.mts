import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { repository } from '../tools/project.mjs'

function example(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'blood eas '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'package.json')
  const config = join(dir, 'eas.json')
  const app = { dependencies: { expo: '*', 'blood-native': '*' }, scripts: { test: 'blood-native test' } }
  writeFileSync(file, JSON.stringify(app))
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src/package.blood'), 'Package { name: "app" }')
  const run = (...args: string[]) => spawnSync(process.execPath, [
    join(repository, 'packages/blood-native/bin/blood-native.mjs'), 'eas', ...args,
  ], { cwd: dir, encoding: 'utf8', env: { ...process.env, EAS_BUILD: '' } })
  return { run, app, file, config }
}

test('EAS configuration is local, opt-in and repeatable', (t) => {
  const { run, app, file, config } = example(t)
  assert.equal(run().status, 0)
  assert.equal(existsSync(config), false)
  assert.equal(readFileSync(file, 'utf8'), JSON.stringify(app))
  const result = run('--apply')
  assert.equal(result.status, 0, result.stderr)
  const { build } = JSON.parse(readFileSync(config, 'utf8'))
  assert.equal(build.preview.android.buildType, 'apk')
  assert.equal(build.preview.ios.simulator, true)
  assert.equal(build.production.android.buildType, 'app-bundle')
  assert.equal(build.production.env.BLOOD_ENGINE, 'native')
  const scripts = JSON.parse(readFileSync(file, 'utf8')).scripts
  assert.equal(scripts.test, app.scripts.test)
  assert.equal(scripts['eas-build-post-install'], 'blood-native eas --worker')
  assert.match(run('--apply').stdout, /already installed/)
  assert.match(run('--worker').stderr, /only inside an EAS/)
})

test('custom EAS profiles and hooks survive configuration attempts', (t) => {
  const { run, app, file, config } = example(t)
  writeFileSync(config, '{"build":{}}')
  assert.equal(run('--apply').status, 1)
  assert.equal(readFileSync(file, 'utf8'), JSON.stringify(app))
  assert.equal(readFileSync(config, 'utf8'), '{"build":{}}')
  rmSync(config)
  const custom = JSON.stringify({ ...app, scripts: { 'eas-build-post-install': 'custom' } })
  writeFileSync(file, custom)
  assert.equal(run('--apply').status, 1)
  assert.equal(readFileSync(file, 'utf8'), custom)
  assert.equal(existsSync(config), false)
})

test('EAS checks inherited native profiles without writing files or running hooks', (t) => {
  const { run, config, file } = example(t)
  assert.equal(run('--check').status, 1)
  assert.equal(existsSync(config), false)
  assert.equal(run('--apply').status, 0)
  const manifest = readFileSync(file, 'utf8')
  const original = readFileSync(config, 'utf8')
  const all = run('--check')
  assert.equal(all.status, 0, all.stderr)
  assert.match(all.stdout, /preview/)
  assert.match(all.stdout, /production/)
  const profiles = JSON.stringify({ build: {
    base: { env: { BLOOD_ENGINE: 'native', API_TOKEN: 'private-value' } },
    internal: { extends: 'base', ios: { simulator: true }, android: { buildType: 'apk' } },
    bad: { extends: 'base', ios: { env: { BLOOD_ENGINE: 'javascript' } } },
  } })
  writeFileSync(config, profiles)
  const check = run('--check', '--profile', 'internal')
  assert.equal(check.status, 0, check.stderr)
  assert.match(check.stdout, /simulator/)
  assert.match(check.stdout, /apk/)
  const fail = run('--check')
  assert.equal(fail.status, 1)
  assert.match(fail.stderr, /bad.*ios.*BLOOD_ENGINE/)
  assert.doesNotMatch(fail.stdout + fail.stderr, /private-value/)
  assert.equal(run('--check', '--apply').status, 1)
  assert.equal(run('--apply', '--profile', 'internal').status, 1)
  assert.equal(readFileSync(file, 'utf8'), manifest)
  assert.equal(readFileSync(config, 'utf8'), profiles)
  writeFileSync(config, original)
  assert.equal(run('--check').status, 0)
})

test('EAS check rejects invalid inheritance, malformed profiles and absent hooks', (t) => {
  const { run, config, file, app } = example(t)
  assert.equal(run('--apply').status, 0)
  for (const build of [
    {}, [], { a: null }, { a: { extends: 'constructor' } },
    { a: { extends: 'b' }, b: { extends: 'a' } },
    { a: { env: { BLOOD_ENGINE: 'native' }, android: { buildType: 'aab' } } },
    { a: { env: { BLOOD_ENGINE: 'native' }, ios: { simulator: 'false' } } },
    { a: { env: { BLOOD_ENGINE: 'native' }, ios: { env: [] } } },
  ]) {
    writeFileSync(config, JSON.stringify({ build }))
    const result = run('--check')
    assert.equal(result.status, 1)
    assert.match(result.stderr, /eas.json/)
  }
  writeFileSync(config, '{"private":"private-value"')
  const invalid = run('--check')
  assert.equal(invalid.status, 1)
  assert.doesNotMatch(invalid.stderr, /private-value/)
  writeFileSync(config, JSON.stringify({ build: { a: { env: { BLOOD_ENGINE: 'native' } } } }))
  writeFileSync(file, JSON.stringify(app))
  assert.match(run('--check').stderr, /eas-build-post-install/)
})

test('EAS resolves up to five profiles and applies inherited platform overrides last', (t) => {
  const { run, config, file, app } = example(t)
  const manifest = { ...app, scripts: { 'eas-build-post-install': 'custom-hook' } }
  writeFileSync(file, JSON.stringify(manifest))
  const build = {
    a: { ios: { env: { BLOOD_ENGINE: 'native' } }, android: { env: { BLOOD_ENGINE: 'native' } } },
    b: { extends: 'a', env: { BLOOD_ENGINE: 'javascript' } },
    c: { extends: 'b' }, d: { extends: 'c' }, e: { extends: 'd' }, f: { extends: 'e' },
  }
  writeFileSync(config, JSON.stringify({ build }))
  const result = run('--check', '--profile', 'e')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Custom eas-build-post-install/)
  assert.match(run('--check', '--profile', 'f').stderr, /five profiles/)
  writeFileSync(config, JSON.stringify({ build: { bad: { extends: { env: { KEY: 'private-value' } } } } }))
  const invalid = run('--check')
  assert.equal(invalid.status, 1)
  assert.doesNotMatch(invalid.stderr, /private-value/)
})

test('EAS accepts JSON5 profiles without rewriting them', (t) => {
  const { run, config } = example(t)
  assert.equal(run('--apply').status, 0)
  const source = "{ build: { /* preview */ app: { env: { BLOOD_ENGINE: 'native', }, }, }, }"
  writeFileSync(config, source)
  const result = run('--check')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(readFileSync(config, 'utf8'), source)
})
