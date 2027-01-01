import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import JSON5 from 'json5'
import { openProject } from './project.mjs'
import { bloodVersion, findBlood, TESTED_BLOOD } from './toolchain.mjs'

const hook = 'blood-native eas --worker'
const installer = 'https://raw.githubusercontent.com/anomalyco/blood/e81cbcb1b714fe58b5f7105029795fb684385674/tools/install/install.sh'
const digest = 'aa370ee4ec5204e7c76273840e27af55ca55a72f8171f29de323aae0ad6a2a6e'
const profiles = {
  build: {
    preview: {
      distribution: 'internal',
      env: { BLOOD_ENGINE: 'native' },
      ios: { simulator: true },
      android: { buildType: 'apk' },
    },
    production: { distribution: 'store', env: { BLOOD_ENGINE: 'native' }, android: { buildType: 'app-bundle' } },
  },
}

function inspectApp(root) {
  const file = join(root, 'package.json')
  const config = join(root, 'eas.json')
  const manifest = lstatSync(file)
  if (!manifest.isFile()) throw new Error('Expected a regular package.json')
  const source = readFileSync(file, 'utf8')
  const pkg = JSON.parse(source)
  if (!pkg.dependencies?.expo || !pkg.dependencies['blood-native']) throw new Error('Expected Expo and blood-native dependencies')
  if (openProject(root).options.blood !== TESTED_BLOOD) throw new Error('These profiles require Blood ' + TESTED_BLOOD)
  if (pkg.scripts !== undefined && (!pkg.scripts || typeof pkg.scripts !== 'object' || Array.isArray(pkg.scripts))) {
    throw new Error('Expected package.json scripts to be an object')
  }
  return { file, config, manifest, pkg, existing: pkg.scripts?.['eas-build-post-install'] }
}

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function checkProfile(build, profile) {
  const chain = []
  const seen = new Set()
  for (let name = profile; name !== undefined;) {
    if (typeof name !== 'string' || !name) throw new Error('eas.json expects a nonempty build profile name')
    if (!Object.hasOwn(build, name) || !record(build[name])) {
      throw new Error('eas.json needs a build profile named ' + JSON.stringify(name))
    }
    if (seen.has(name)) throw new Error('eas.json has circular inheritance at ' + name)
    if (seen.size === 5) throw new Error('eas.json limits inheritance to five profiles including ' + profile)
    seen.add(name)
    const item = build[name]
    for (const part of [item, item.android, item.ios]) {
      if (part !== undefined && (!record(part) || (part.env !== undefined && !record(part.env)))) {
        throw new Error('eas.json expects platform and env objects in ' + name)
      }
    }
    chain.unshift(item)
    name = item.extends
  }
  const common = Object.assign(Object.create(null), ...chain.map(p => p.env))
  for (const platform of ['android', 'ios']) {
    const env = Object.assign(Object.create(null), common, ...chain.map(p => p[platform]?.env))
    if (env.BLOOD_ENGINE !== 'native') throw new Error('eas.json ' + profile + ' ' + platform + ' needs env.BLOOD_ENGINE set to native')
  }
  const android = Object.assign(Object.create(null), ...chain.map(p => p.android))
  const ios = Object.assign(Object.create(null), ...chain.map(p => p.ios))
  if (android.buildType !== undefined && !['apk', 'app-bundle'].includes(android.buildType)) {
    throw new Error('eas.json ' + profile + ' needs android.buildType apk or app-bundle')
  }
  if (ios.simulator !== undefined && typeof ios.simulator !== 'boolean') {
    throw new Error('eas.json ' + profile + ' needs a boolean ios.simulator')
  }
  return profile + '   Android ' + (android.buildType ?? 'default') + '   iOS ' + (ios.simulator ? 'simulator' : 'device')
}

export function checkEas(root, profile, say) {
  const { config, existing } = inspectApp(root)
  if (!lstatSync(config, { throwIfNoEntry: false })?.isFile()) throw new Error('Expected a regular eas.json. Run blood-native eas to preview setup.')
  const source = readFileSync(config, 'utf8')
  let build
  try {
    build = JSON.parse(source)?.build
  } catch {
    try {
      build = JSON5.parse(source)?.build
    } catch {
      throw new Error('Expected valid JSON or JSON5 in eas.json')
    }
  }
  if (!record(build) || !Object.keys(build).length) throw new Error('Expected build profiles in eas.json')
  if (typeof existing !== 'string' || !existing.trim()) throw new Error('Missing eas-build-post-install in package.json. Add ' + hook)
  if (existing !== hook) say('Custom eas-build-post-install. Confirm it runs ' + hook)
  for (const name of profile === undefined ? Object.keys(build) : [profile]) say(checkProfile(build, name))
}

export function configureEas(root, apply, say) {
  const { file, config, manifest, pkg, existing } = inspectApp(root)
  if (existing !== undefined && existing !== hook) throw new Error('Keeping existing eas-build-post-install. Chain the Blood hook manually.')
  const previous = lstatSync(config, { throwIfNoEntry: false })
  const json = JSON.stringify(profiles, null, 2) + '\n'
  if (previous && (!previous.isFile() || readFileSync(config, 'utf8') !== json)) throw new Error('Keeping existing eas.json. Merge the profiles manually.')
  if (previous && existing) return say('EAS profiles and hook already installed.')
  say((previous ? 'Keep' : 'Create') + ' eas.json with preview and production profiles')
  say((existing ? 'Keep' : 'Add') + ' eas-build-post-install = ' + hook)
  if (!apply) return say('Preview only. Run blood-native eas --apply to write the files.')
  const tmp = mkdtempSync(join(root, '.eas-'))
  const next = join(tmp, 'package.json')
  try {
    if (!existing) {
      pkg.scripts = { ...pkg.scripts, 'eas-build-post-install': hook }
      writeFileSync(next, JSON.stringify(pkg, null, 2) + '\n', { mode: manifest.mode })
    }
    if (!previous) writeFileSync(config, json, { flag: 'wx' })
    try {
      if (!existing) renameSync(next, file)
    } catch (error) {
      if (!previous) rmSync(config)
      throw error
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

export function setupWorker() {
  if (process.env.EAS_BUILD !== 'true' || !['android', 'ios'].includes(process.env.EAS_BUILD_PLATFORM)) {
    throw new Error('The worker hook runs only inside an EAS mobile build.')
  }
  let binary
  try {
    binary = findBlood()
  } catch {
    const script = execFileSync('curl', ['-fsSL', '--retry', '3', '--max-time', '60', installer])
    if (createHash('sha256').update(script).digest('hex') !== digest) throw new Error('Unexpected Blood installer checksum')
    execFileSync('sh', ['-s', '--', '--version', TESTED_BLOOD], { input: script, stdio: ['pipe', 'inherit', 'inherit'] })
    binary = findBlood()
  }
  const version = bloodVersion(binary)
  if (!version.startsWith('blood ' + TESTED_BLOOD + ' ')) throw new Error('Expected Blood ' + TESTED_BLOOD + ', got ' + version)
  console.log(version)
}
