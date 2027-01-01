import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

test('start uses the installed Expo CLI and limits offline sessions to localhost', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'local expo '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cli = fileURLToPath(new URL('../bin/blood-native.mjs', import.meta.url))
  const start = (...args: string[]) => spawnSync(process.execPath, [cli, 'start', '--project', root, ...args], { encoding: 'utf8' })
  mkdirSync(join(root, 'src'))
  writeFileSync(join(root, 'package.json'), '{}')
  writeFileSync(join(root, 'src/package.blood'), 'Package { name: "app" }')
  assert.match(start().stderr, /Install Expo/)
  const expo = join(root, 'node_modules/expo')
  mkdirSync(expo, { recursive: true })
  writeFileSync(join(expo, 'package.json'), JSON.stringify({ bin: { expo: 'cli.cjs' } }))
  writeFileSync(join(expo, 'cli.cjs'), 'console.log(process.env.EXPO_OFFLINE, process.argv.slice(2).join(" "))')
  assert.equal(start('--android').stdout.trim(), `${process.env.EXPO_OFFLINE} start --android`)
  assert.equal(start('--offline', '--ios', '--port', '8099').stdout.trim(), '1 start --localhost --ios --port 8099')
  assert.match(start('--ios', '--android').stderr, /Choose either/)
  assert.match(start('--port', '0').stderr, /65535/)
})
