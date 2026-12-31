import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { openProject, repository } from '../tools/project.mjs'
import { pagesAddress, share, withoutPassword, writeShare } from '../tools/share.mjs'

const address = 'https://ada.github.io/hop/'

function scratch(t: TestContext) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'bn-share-')))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

function app(t: TestContext) {
  const root = join(scratch(t), 'hop')
  mkdirSync(root)
  for (const name of ['src', 'assets', 'package.json']) cpSync(join(repository, 'examples/counter', name), join(root, name), { recursive: true })
  writeFileSync(join(root, 'app.json'), JSON.stringify({ expo: { name: 'Hop "& run"', slug: 'hop', icon: './assets/icon.png' } }))
  return root
}

async function serve(t: TestContext, status: number) {
  const server = createServer((_, response) => response.writeHead(status).end('hello'))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => server.close())
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/hop/`
}

const yes = async () => true
const quiet = () => {}
const git = (folder: string, ...args: string[]) => execFileSync('git', args, { cwd: folder, encoding: 'utf8', stdio: 'pipe' }).trim()

function published(t: TestContext) {
  const root = app(t)
  const remote = join(scratch(t), 'hop.git')
  git(root, 'init', '--quiet', '--bare', remote)
  git(root, 'init', '--quiet')
  git(root, 'config', 'user.name', 'Ada')
  git(root, 'config', 'user.email', 'ada@example.com')
  git(root, 'remote', 'add', 'origin', remote)
  return { root, remote }
}

test('the link of a GitHub repository', () => {
  for (const remote of ['https://github.com/Ada/hop.git', 'git@github.com:Ada/hop.git', 'https://github.com/Ada/hop', 'ssh://git@github.com/Ada/hop.git']) {
    assert.equal(pagesAddress(remote), address)
  }
  assert.equal(pagesAddress('https://github.com/Ada/ada.github.io.git'), 'https://ada.github.io/')
  assert.equal(pagesAddress('https://gitlab.com/Ada/hop.git'), null)
})

test('a chat finds a name and a picture behind the link', async (t) => {
  const root = app(t)
  const out = join(root, 'dist')
  await writeShare(openProject(root), out, { address })
  let page = readFileSync(join(out, 'index.html'), 'utf8')
  assert.ok(page.includes('<meta property="og:title" content="Hop &quot;&amp; run&quot;">'))
  assert.ok(page.includes(`<meta property="og:image" content="${address}icon.png">`))
  assert.ok(page.includes('<meta name="twitter:card" content="summary">'))
  await writeShare(openProject(root), out, { address, picture: join(root, 'assets/icon.png') })
  page = readFileSync(join(out, 'index.html'), 'utf8')
  assert.ok(page.includes(`<meta property="og:image" content="${address}card.png">`))
  await assert.rejects(writeShare(openProject(root), out, { address, picture: join(root, 'no.png') }), /There is no picture/)
})

const branch = (remote: string) => git(remote, 'for-each-ref', '--format=%(objectname)', 'refs/heads/gh-pages')
const names = (remote: string) => git(remote, 'ls-tree', '-r', '--name-only', 'gh-pages').split('\n')

function change(t: TestContext, remote: string, edit: (folder: string) => void) {
  const folder = join(scratch(t), 'branch')
  git(remote, 'worktree', 'add', '--quiet', folder, 'gh-pages')
  edit(folder)
  git(folder, 'add', '--all')
  git(folder, '-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', 'commit', '--quiet', '--message', 'By hand')
  git(remote, 'worktree', 'remove', folder)
}

test('nothing is sent before a yes to the address and every file', async (t) => {
  const { root, remote } = published(t)
  const url = await serve(t, 404)
  const said: string[] = []
  let asked = ''
  const answer = async () => ((asked = said.join('\n')), false)
  assert.equal(await share(openProject(root), { url }, (line: string) => said.push(line), answer), false)
  assert.equal(branch(remote), '')
  assert.ok(asked.includes(url) && asked.includes(`${remote}, branch gh-pages`) && asked.includes('Ada <ada@example.com>'))
  assert.equal(said.at(-1), '\nNothing was sent.')
  assert.equal(await share(openProject(root), { url }, quiet, yes), true)
  const shown = asked.split('\n').map((line) => /^ +[\d.]+ [KM]?B  (.+)$/.exec(line)?.[1]).filter(Boolean)
  assert.deepEqual(shown, names(remote))
  for (const name of ['index.html', 'app.wasm', 'runtime.js', 'icon.png', '.nojekyll']) assert.ok(shown.includes(name), name)
})

test('a password in the address of the repository is not shown', () => {
  assert.equal(withoutPassword('https://ada:secret@github.com/Ada/hop.git'), 'https://github.com/Ada/hop.git')
  assert.equal(withoutPassword("fatal: unable to access 'https://secret@github.com/Ada/hop.git/'"), "fatal: unable to access 'https://github.com/Ada/hop.git/'")
  assert.equal(withoutPassword('git@github.com:Ada/hop.git'), 'git@github.com:Ada/hop.git')
})

test('the next share takes the place of the last one, and keeps files that are not from it', async (t) => {
  const { root, remote } = published(t)
  const url = await serve(t, 404)
  await share(openProject(root), { url, picture: join(root, 'assets/icon.png') }, quiet, yes)
  assert.ok(names(remote).includes('card.png'))
  change(t, remote, (folder) => {
    writeFileSync(join(folder, 'CNAME'), 'hop.example.com\n')
    mkdirSync(join(folder, 'blog'))
    writeFileSync(join(folder, 'blog/index.html'), 'My blog')
  })
  const before = branch(remote)
  const said: string[] = []
  await share(openProject(root), { url }, (line: string) => said.push(line), yes)
  assert.equal(git(remote, 'rev-parse', 'gh-pages^'), before)
  assert.equal(git(remote, 'show', 'gh-pages:CNAME'), 'hop.example.com')
  assert.equal(git(remote, 'show', 'gh-pages:blog/index.html'), 'My blog')
  assert.ok(!names(remote).includes('card.png'))
  assert.match(said.join('\n'), /These go away:\n\n  card\.png\n[^]*stay:\n\n  CNAME\n  blog\/index\.html/)
  const last = branch(remote)
  await share(openProject(root), { url }, quiet, yes)
  assert.equal(branch(remote), last)
})

test('a site that something else made stays', async (t) => {
  const { root, remote } = published(t)
  const url = await serve(t, 404)
  git(root, 'commit', '--quiet', '--allow-empty', '--message', 'My site')
  git(root, 'push', '--quiet', 'origin', 'HEAD:refs/heads/gh-pages')
  const before = branch(remote)
  await assert.rejects(share(openProject(root), { url }, quiet, yes), /didn't make/)
  assert.equal(branch(remote), before)

  const other = published(t)
  await assert.rejects(share(openProject(other.root), { url: await serve(t, 200) }, quiet, yes), /There is a site at/)
  assert.equal(branch(other.remote), '')

  const mixed = published(t)
  await share(openProject(mixed.root), { url }, quiet, yes)
  change(t, mixed.remote, (folder) => writeFileSync(join(folder, 'card.png'), 'mine'))
  const kept = branch(mixed.remote)
  await assert.rejects(share(openProject(mixed.root), { url, picture: join(mixed.root, 'assets/icon.png') }, quiet, yes), /card\.png .* is not from blood-native/)
  assert.equal(branch(mixed.remote), kept)
})
