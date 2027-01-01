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

test('Expo version checks use the local SDK and installed packages, including hoisted and scoped modules', t => {
  const root = mkdtempSync(join(tmpdir(), 'expo versions '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const project = join(root, 'apps', 'test')
  mkdirSync(project, { recursive: true })
  const install = (dir: string, name: string, version: string) => {
    const path = join(dir, 'node_modules', name)
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'package.json'), JSON.stringify({ name, version, exports: './index.js' }))
    writeFileSync(join(path, 'index.js'), 'throw new Error("must not load")')
    return path
  }
  const run = (...args: string[]) => spawnSync(process.execPath,
    [cli, 'expo-audit', '--project', project, '--versions', ...args], { encoding: 'utf8' })
  const file = join(project, 'package.json')
  const manifest = JSON.stringify({
    dependencies: { expo: '*', '@expo/ui': '*', 'react-native': '*', unknown: '*' },
    devDependencies: { 'jest-expo': '*' },
    optionalDependencies: { 'expo-camera': '*' },
  })
  writeFileSync(file, manifest)
  writeFileSync(join(project, 'app.config.js'), 'throw new Error("must not load")')
  assert.match(run().stderr, /Expo SDK/)
  const index = join(install(root, 'expo', '58.1.0'), 'bundledNativeModules.json')
  writeFileSync(index, JSON.stringify({ '@expo/ui': '~58.2.1', 'expo-camera': '*', 'react-native': '0.88.2', 'jest-expo': '^58.0.0' }))
  install(root, '@expo/ui', '58.2.4')
  install(root, 'jest-expo', '58.1.0')
  install(project, '@expo/ui', '58.3.0')
  const result = run('--json')
  assert.equal(result.status, 1)
  const report = JSON.parse(result.stdout)
  assert.equal(report.sdk, '58.1.0')
  assert.deepEqual(report.packages.map((item: { dependency: string, status: string }) => [item.dependency, item.status]),
    [['@expo/ui', 'mismatch'], ['expo-camera', 'optional'], ['jest-expo', 'compatible'], ['react-native', 'missing']])
  assert.match(run().stdout, /@expo\/ui.*58\.3\.0.*~58\.2\.1/)
  install(root, 'react-native', '0.88.2')
  rmSync(join(project, 'node_modules'), { recursive: true })
  assert.equal(run().status, 0)
  assert.equal(run('--check', 'camera').status, 1)
  assert.equal(run('camera').status, 1)
  assert.equal(readFileSync(file, 'utf8'), manifest)
  writeFileSync(index, '[]')
  assert.equal(run().status, 1)
})

test('Expo install exclusions apply to mismatches only while the SDK recommendation matches', t => {
  const root = mkdtempSync(join(tmpdir(), 'expo exclusions '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const name of ['expo', '@expo/ui', 'react-native']) {
    const dir = join(root, 'node_modules', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version: '58.1.0' }))
  }
  const index = join(root, 'node_modules/expo/bundledNativeModules.json')
  const ranges = { '@expo/ui': '~58.2.1', 'react-native': '0.88.2' }
  writeFileSync(index, JSON.stringify(ranges))
  const run = (exclude: unknown, ...args: string[]) => {
    writeFileSync(join(root, 'package.json'), JSON.stringify({
      dependencies: { '@expo/ui': '*', 'react-native': '*' },
      expo: { install: { exclude } },
    }))
    return spawnSync(process.execPath, [cli, 'expo-audit', '--project', root, '--versions', ...args], { encoding: 'utf8' })
  }
  const rules = ['@expo/ui@^58.2.0', 'react-native@0.88.2']
  const result = run(rules, '--json')
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout).packages.map((item: { status: string }) => item.status), ['excluded', 'excluded'])
  assert.match(run(['@expo/ui', 'react-native']).stdout, /@expo\/ui.*excluded/)
  for (const rule of ['@expo/ui@~58.2.2', '@expo/ui@58.2.1', '@expo/ui@latest', '@expo/ui@^58.1.0 <58.2']) {
    assert.equal(run(['@expo/ui', rule, 'react-native']).status, 1)
  }
  assert.match(run('react-native').stderr, /expo\.install\.exclude/)
  assert.match(run([42]).stderr, /expo\.install\.exclude/)
  writeFileSync(index, JSON.stringify({ ...ranges, '@expo/ui': '~59.0.0' }))
  assert.equal(run(rules).status, 1)
  writeFileSync(index, JSON.stringify({ ...ranges, '@expo/ui': '59.0.0-beta.1' }))
  assert.equal(run(['@expo/ui', 'react-native']).status, 0)
  writeFileSync(index, JSON.stringify({ ...ranges, '@expo/ui': '58.1.0' }))
  assert.match(run(['@expo/ui', 'react-native']).stdout, /@expo\/ui.*compatible/)
  writeFileSync(join(root, 'node_modules/@expo/ui/package.json'), JSON.stringify({ version: '58.1.1-beta.1' }))
  writeFileSync(index, JSON.stringify({ ...ranges, '@expo/ui': '~58.1.0' }))
  assert.equal(run(['react-native']).status, 0)
  rmSync(join(root, 'node_modules/react-native'), { recursive: true })
  assert.match(run(['react-native']).stdout, /react-native.*missing/)
})
