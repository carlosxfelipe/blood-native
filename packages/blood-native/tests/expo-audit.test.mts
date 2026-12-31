import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { repository } from '../tools/project.mjs'

const cli = join(repository, 'packages/blood-native/bin/blood-native.mjs')

test('expo audit describes declared packages without installing or executing project code', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'expo audit '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, 'expo-audit', '--project', root, ...args], { encoding: 'utf8' })
  const manifest = join(root, 'package.json')
  writeFileSync(manifest, JSON.stringify({
    dependencies: { expo: '*', 'expo-camera': '*', 'expo-example-only': '*', 'react-native': '*' },
    optionalDependencies: { 'expo-camera': '*', 'expo-sensors': '*' },
    devDependencies: { 'expo-dev-client': '*' },
  }))
  writeFileSync(join(root, 'app.config.js'), 'throw new Error("do not execute")')
  const result = run('--json')
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.deepEqual(report.map((entry: { dependency: string }) => entry.dependency), ['expo-camera', 'expo-example-only', 'expo-sensors'])
  assert.equal(report[0].recipes[0].name, 'camera')
  assert.equal(report[0].recipes[0].module, 'ExpoCamera')
  assert.equal(report[0].recipes[0].bindings[0].method, 'getCameraPermissionsAsync')
  assert.deepEqual(report[1].recipes, [])
  assert.ok(report[2].recipes.some((entry: { name: string }) => entry.name === 'gyroscope'))
  assert.match(run().stdout, /expo-example-only.*no built-in recipe/)
  assert.match(run().stdout, /get_camera_permission/)
  assert.equal(run('--apply').status, 1)
  assert.deepEqual(readdirSync(root).sort(), ['app.config.js', 'package.json'])
  writeFileSync(manifest, '{}')
  assert.deepEqual(JSON.parse(run('--json').stdout), [])
  assert.match(run().stdout, /No expo-/)
})

test('expo audit checks selected bindings without installing or overwriting them', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'expo check '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const run = (...args: string[]) => spawnSync(process.execPath, [cli, 'expo-audit', '--project', root, ...args], { encoding: 'utf8' })
  const dir = join(root, 'screens')
  mkdirSync(dir)
  const file = join(dir, 'camera.blood')
  const manifest = join(root, 'package.json')
  const config = { 'blood-native': { app: 'screens' }, dependencies: { 'expo-camera': '*' } }
  writeFileSync(manifest, JSON.stringify(config))
  writeFileSync(join(dir, 'package.blood'), 'Package { name: "example" }')
  const first = run('--check', 'camera', 'network', '--json')
  assert.equal(first.status, 1)
  assert.deepEqual(JSON.parse(first.stdout).map((entry: { declared: boolean, status: string }) => [entry.declared, entry.status]),
    [[true, 'missing'], [false, 'missing']])
  const moduleDir = join(root, 'node_modules/expo-camera')
  mkdirSync(moduleDir, { recursive: true })
  writeFileSync(join(moduleDir, 'index.js'), 'throw new Error("must not load")')
  const add = spawnSync(process.execPath, [cli, 'add', 'camera', '--project', root], { encoding: 'utf8' })
  assert.equal(add.status, 0, add.stderr)
  const generated = readFileSync(file, 'utf8')
  writeFileSync(file, generated.replaceAll('\n', '\r\n'))
  assert.equal(run('--check', 'camera').status, 0)
  for (const field of ['dependencies', 'optionalDependencies']) {
    writeFileSync(manifest, JSON.stringify({ ...config, dependencies: {}, [field]: { 'expo-camera': '' } }))
    assert.equal(run('--check', 'camera').status, 0)
  }
  writeFileSync(manifest, JSON.stringify({ ...config, dependencies: {} }))
  assert.equal(run('--check', 'camera').status, 1)
  writeFileSync(manifest, JSON.stringify(config))
  writeFileSync(file, 'custom')
  const changed = run('--check', 'camera')
  assert.equal(changed.status, 1)
  assert.match(changed.stdout, /different/)
  assert.equal(readFileSync(file, 'utf8'), 'custom')
  if (process.platform !== 'win32') {
    rmSync(file)
    symlinkSync(manifest, file)
    assert.match(run('--check', 'camera').stdout, /not a regular file/)
  }
  assert.equal(run('--check').status, 1)
  assert.equal(run('camera').status, 1)
  assert.equal(run('--check', '../camera').status, 1)
})
