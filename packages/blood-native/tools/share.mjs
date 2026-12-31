import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packSource } from './source.mjs'
import { exportWeb, readConfig, tabIcon } from './web.mjs'

const own = fileURLToPath(new URL('..', import.meta.url))
const BRANCH = 'gh-pages'
const MARK = '.blood-native-share'

const quoted = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

function git(folder, args) {
  try {
    return execFileSync('git', args, { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (error) {
    throw new Error(error.code === 'ENOENT' ? 'git was not found. Install it, or use --out <folder>.' : `git ${args[0]} failed.\n${error.stderr}`)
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

export async function writeShare(project, out, { address, picture = '', copy = false }) {
  if (picture && !/\.(png|jpe?g)$/i.test(picture)) throw new Error('--picture must be a .png or .jpg file.')
  if (picture && !existsSync(picture)) throw new Error(`There is no picture at ${picture}.`)
  if (!copy && existsSync(join(out, 'source.json'))) {
    throw new Error('This folder already contains source.json. Choose a fresh output folder to share without source.')
  }
  if (copy && !/^https?:\/\/[a-zA-Z0-9.:-]+\/[a-zA-Z0-9._~/-]*$/.test(address)) {
    throw new Error('Use a simple site address with letters, numbers, dots, dashes or underscores for --copy.')
  }
  await exportWeb(project, out)
  const { name, slug, description } = readConfig(project)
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
    ['name', 'apple-mobile-web-app-title', title],
  ].map(([kind, key, value]) => `<meta ${kind}="${key}" content="${quoted(value)}">`)
  const head = [...tags, '<link rel="manifest" href="app.webmanifest">', ...(icon ? [`<link rel="apple-touch-icon" href="${icon}">`] : [])].join('\n')
  writeFileSync(join(out, 'app.webmanifest'), JSON.stringify({
    name: title,
    display: 'standalone',
    start_url: '.',
    icons: icon ? [{ src: icon, sizes: 'any', type: icon.endsWith('.png') ? 'image/png' : 'image/jpeg' }] : [],
  }))
  const path = join(out, 'index.html')
  let page = readFileSync(path, 'utf8').replace('<style>', () => `${head}\n<style>`)
  if (copy) {
    writeFileSync(join(out, 'source.json'), packSource(project))
    const word = String(slug ?? title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app'
    const yours = readFileSync(join(own, 'web/yours.html'), 'utf8').replace('id="yours"', `id="yours" data-name="${word}" data-address="${address}"`)
    page = page.replace('</body>', () => `${yours}</body>`)
  }
  writeFileSync(path, page)
}

export async function share(project, { out = '', url = '', picture = '', copy = false, publish = false }, say) {
  if (out && publish) throw new Error('Choose --out or --publish.')
  if (out) {
    if (!url) throw new Error('With --out, say where the folder will be: --url https://example.com/my-app/')
    await writeShare(project, out, { address: checkedAddress(url), picture, copy })
    say(`Wrote ${out}. Put it at ${checkedAddress(url)}`)
    return
  }
  const remote = git(project.root, ['remote', 'get-url', '--push', 'origin'])
  const address = url ? checkedAddress(url) : pagesAddress(remote)
  if (!address) throw new Error('The app is not in a GitHub repository. Use --out <folder> and --url <address> to put it somewhere else.')
  const folder = mkdtempSync(join(tmpdir(), 'blood-native-share-'))
  try {
    git(folder, ['init', '--quiet'])
    const [before] = git(folder, ['ls-remote', remote, `refs/heads/${BRANCH}`]).split('\t')
    if (before) {
      git(folder, ['fetch', '--quiet', '--depth', '1', remote, BRANCH])
      if (!git(folder, ['ls-tree', '--name-only', 'FETCH_HEAD']).split('\n').includes(MARK)) {
        throw new Error(`The branch ${BRANCH} has a site that blood-native didn't make, so it stays as it is. Use --out <folder> and --url <address>.`)
      }
    }
    const site = join(folder, 'site')
    await writeShare(project, site, { address, picture, copy })
    for (const name of [MARK, '.nojekyll']) writeFileSync(join(site, name), '')
    cpSync(site, folder, { recursive: true })
    rmSync(site, { recursive: true })
    git(folder, ['add', '--all'])
    const files = git(folder, ['ls-files'])
    say(`Public preview for ${address} from origin/${BRANCH}\n${files}`)
    if (!publish) {
      say('Nothing published. Repeat with --publish to publish these files.')
      return
    }
    for (const key of ['user.name', 'user.email']) git(folder, ['config', key, git(project.root, ['config', key])])
    git(folder, ['commit', '--quiet', '--message', 'Share the app'])
    git(folder, ['push', '--quiet', `--force-with-lease=refs/heads/${BRANCH}:${before}`, remote, `HEAD:refs/heads/${BRANCH}`])
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
  say(`${address}\n\nThat is the link. It can take a minute. If it stays empty, open the repository on GitHub, then Settings, Pages, and choose the branch ${BRANCH}.`)
}
