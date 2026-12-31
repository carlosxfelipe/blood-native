import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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
