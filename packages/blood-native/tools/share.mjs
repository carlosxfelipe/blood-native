import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { exportWeb, readConfig, tabIcon } from './web.mjs'

const BRANCH = 'gh-pages'
const MARK = '.blood-native-share'

const quoted = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

export const withoutPassword = (text) => text.replace(/(\w+:\/\/)[^/@\s]*@/g, '$1')

function git(folder, args) {
  try {
    return execFileSync('git', args, { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 }).trim()
  } catch (error) {
    throw new Error(error.code === 'ENOENT' ? 'git was not found. Install it, or use --out <folder>.' : `git ${args[0]} failed.\n${withoutPassword(String(error.stderr))}`)
  }
}

function person(folder, key) {
  try {
    return git(folder, ['config', key])
  } catch {
    throw new Error(`git has no ${key} yet. Set it with: git config ${key} "..."`)
  }
}

export function pagesAddress(remote) {
  const [, owner, name] = /github\.com[:/]([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(remote) ?? []
  if (!owner) return null
  const host = `${owner.toLowerCase()}.github.io`
  return name.toLowerCase() === host ? `https://${host}/` : `https://${host}/${name}/`
}

function checkedAddress(text) {
  let url
  try {
    url = new URL(text)
  } catch {
    throw new Error(`--url must be a web address, and is "${text}".`)
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error('--url must start with https://.')
  url.search = ''
  url.hash = ''
  return url.href.endsWith('/') ? url.href : `${url.href}/`
}

export async function writeShare(project, out, { address, picture = '' }) {
  if (picture && !/\.(png|jpe?g)$/i.test(picture)) throw new Error('--picture must be a .png or .jpg file.')
  if (picture && !existsSync(picture)) throw new Error(`There is no picture at ${picture}.`)
  await exportWeb(project, out)
  const { name, description } = readConfig(project)
  const title = typeof name === 'string' ? name : 'app'
  const icon = tabIcon(project)?.file
  const card = picture ? `card${extname(picture).toLowerCase()}` : icon
  if (picture) copyFileSync(picture, join(out, card))
  const about = typeof description === 'string' && description ? description : 'Tap to open it. There is nothing to install.'
  const tags = [
    ['property', 'og:title', title],
    ['property', 'og:description', about],
    ['property', 'og:type', 'website'],
    ['property', 'og:url', address],
    ...(card ? [['property', 'og:image', address + card]] : []),
    ['name', 'description', about],
    ['name', 'twitter:card', picture ? 'summary_large_image' : 'summary'],
  ].map(([kind, key, value]) => `<meta ${kind}="${key}" content="${quoted(value)}">`)
  const path = join(out, 'index.html')
  writeFileSync(path, readFileSync(path, 'utf8').replace('<style>', () => `${tags.join('\n')}\n<style>`))
}

function filesIn(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1).split('\\').join('/'))
    .sort()
}

function size(bytes) {
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

async function answers(address) {
  try {
    return (await fetch(address, { signal: AbortSignal.timeout(10_000) })).ok
  } catch {
    return false
  }
}

const elsewhere = 'Use --out <folder> and --url <address> to put the app somewhere else.'

export async function share(project, { out = '', url = '', picture = '' }, say, agree) {
  if (out) {
    if (!url) throw new Error('With --out, say where the folder will be: --url https://example.com/my-app/')
    await writeShare(project, out, { address: checkedAddress(url), picture })
    say(`Wrote ${out}. Put it at ${checkedAddress(url)}`)
    return true
  }
  const remote = git(project.root, ['remote', 'get-url', '--push', 'origin'])
  const address = url ? checkedAddress(url) : pagesAddress(remote)
  if (!address) throw new Error(`The app is not in a GitHub repository. ${elsewhere}`)
  const author = { name: person(project.root, 'user.name'), email: person(project.root, 'user.email') }
  const work = mkdtempSync(join(tmpdir(), 'blood-native-share-'))
  const site = join(work, 'site')
  const branch = join(work, 'branch')
  try {
    mkdirSync(branch)
    git(branch, ['init', '--quiet'])
    for (const [key, value] of Object.entries({ 'user.name': author.name, 'user.email': author.email, 'core.autocrlf': 'false' })) git(branch, ['config', key, value])
    let mine = []
    if (git(branch, ['ls-remote', remote, `refs/heads/${BRANCH}`])) {
      git(branch, ['fetch', '--quiet', '--depth', '1', remote, BRANCH])
      git(branch, ['checkout', '--quiet', '--detach', 'FETCH_HEAD'])
      if (!existsSync(join(branch, MARK))) throw new Error(`The branch ${BRANCH} has a site that blood-native didn't make, so it stays as it is. ${elsewhere}`)
      mine = readFileSync(join(branch, MARK), 'utf8').split('\n').filter(Boolean)
    } else if (await answers(address)) {
      throw new Error(`There is a site at ${address} already, so it stays as it is. ${elsewhere}`)
    }
    await writeShare(project, site, { address, picture })
    writeFileSync(join(site, '.nojekyll'), '')
    writeFileSync(join(site, MARK), [...filesIn(site), MARK].map((name) => `${name}\n`).join(''))
    const files = filesIn(site)
    const there = git(branch, ['ls-files', '-z']).split('\0').filter(Boolean)
    const others = there.filter((name) => !mine.includes(name))
    const taken = others.find((name) => files.includes(name))
    if (taken) throw new Error(`${taken} on the branch ${BRANCH} is not from blood-native, so it stays as it is. ${elsewhere}`)
    const gone = there.filter((name) => mine.includes(name) && !files.includes(name))
    say(`Link        ${address}`)
    say(`Goes to     ${withoutPassword(remote)}, branch ${BRANCH}`)
    say(`Written by  ${author.name} <${author.email}>, which the commit shows`)
    say(`\nEveryone can open these files:\n`)
    for (const name of files) say(`  ${size(statSync(join(site, name)).size).padStart(7)}  ${name}`)
    if (gone.length) say(`\nThese go away:\n\n${gone.map((name) => `  ${name}`).join('\n')}`)
    if (others.length) say(`\nThese are not from blood-native and stay:\n\n${others.map((name) => `  ${name}`).join('\n')}`)
    say('\nText in your Blood code is in app.wasm, so a key or a password there is public too.')
    if (!(await agree())) {
      say('\nNothing was sent.')
      return false
    }
    for (const name of there) if (mine.includes(name)) rmSync(join(branch, name), { force: true })
    cpSync(site, branch, { recursive: true })
    git(branch, ['add', '--all', '--force'])
    if (git(branch, ['status', '--porcelain'])) {
      git(branch, ['commit', '--quiet', '--message', 'Share the app'])
      git(branch, ['push', '--quiet', remote, `HEAD:refs/heads/${BRANCH}`])
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  say(`\n${address}\n\nThat is the link. It can take a minute. If it stays empty, open the repository on GitHub, then Settings, Pages, and choose the branch ${BRANCH}.`)
  return true
}
