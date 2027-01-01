import { lstatSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import semver from 'semver'
import { sameSource } from './module.mjs'
import { describeBinding, listBindings } from './add.mjs'

export function auditExpo(project) {
  const manifest = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'))
  const dependencies = Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })
    .filter(name => name.startsWith('expo-')).sort()
  const catalog = listBindings()
  return dependencies.map(dependency => ({
    dependency,
    recipes: catalog.filter(entry => entry.dependency === dependency).map(({ name }) => {
      const contract = JSON.parse(readFileSync(new URL('./recipes/' + name + '.json', import.meta.url), 'utf8'))
      return { name, module: contract.module, bindings: contract.bindings }
    }),
  }))
}

export function printAudit(report, say) {
  if (!report.length) return say('No expo- packages declared in dependencies or optionalDependencies.')
  for (const { dependency, recipes } of report) {
    if (!recipes.length) {
      say(dependency + ' — no built-in recipe')
      continue
    }
    say(dependency)
    for (const { name, bindings } of recipes) {
      say('  blood-native add ' + name + '  (' + bindings.map(binding => binding.as).join(', ') + ')')
    }
  }
}

export function checkBindings(project, names) {
  const manifest = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'))
  return Array.from(new Set(names), name => {
    const { file, label, source, dependency } = describeBinding(name, project)
    const declared = Object.hasOwn(manifest.dependencies ?? {}, dependency) || Object.hasOwn(manifest.optionalDependencies ?? {}, dependency)
    const stat = lstatSync(file, { throwIfNoEntry: false })
    let status = 'missing'
    if (stat && !stat.isFile()) status = 'not a regular file'
    else if (stat) status = sameSource(readFileSync(file, 'utf8'), source) ? 'current' : 'different'
    return { name, file: label, dependency, declared, status }
  })
}

function installed(project, name) {
  if (!/^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/.test(name)) throw new Error('Invalid package name in Expo version check')
  for (let dir = project; ; dir = dirname(dir)) {
    const folder = join(dir, 'node_modules', name)
    const path = join(folder, 'package.json')
    if (lstatSync(path, { throwIfNoEntry: false })) {
      const { version } = JSON.parse(readFileSync(path, 'utf8'))
      if (!semver.valid(version)) throw new Error('Invalid installed version for ' + name)
      return { folder, version }
    }
    if (dirname(dir) === dir) return null
  }
}

function installExclusions(entries = []) {
  if (!Array.isArray(entries) || entries.some(entry => typeof entry !== 'string' || !entry.trim())) {
    throw new Error('Expected expo.install.exclude to be an array of package names or version specs')
  }
  const rules = new Map()
  for (const entry of entries) {
    const separator = entry.indexOf('@', 1)
    if (separator < 0) rules.set(entry, true)
    else rules.set(entry.slice(0, separator), entry.slice(separator + 1).trim())
  }
  return rules
}

function excluded(expected, rule) {
  if (rule === true) return true
  if (!rule || !semver.validRange(rule)) return false
  return semver.valid(rule) ? expected === rule : semver.subset(expected, rule)
}

export function checkVersions(project) {
  const manifest = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'))
  const expo = installed(project, 'expo')
  if (!expo) throw new Error('Install the Expo SDK in the app before checking versions.')
  const ranges = JSON.parse(readFileSync(join(expo.folder, 'bundledNativeModules.json'), 'utf8'))
  if (!ranges || typeof ranges !== 'object' || Array.isArray(ranges) || !Object.keys(ranges).length) {
    throw new Error('Expected an Expo SDK package map in bundledNativeModules.json')
  }
  const exclusions = installExclusions(manifest.expo?.install?.exclude)
  const optional = manifest.optionalDependencies ?? {}
  const packages = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies, ...optional })
    .filter(name => Object.hasOwn(ranges, name)).sort().map(dependency => {
      const expected = ranges[dependency]
      if (typeof expected !== 'string' || !expected.trim() || !semver.validRange(expected)) {
        throw new Error('Invalid Expo SDK range for ' + dependency)
      }
      const version = installed(project, dependency)?.version ?? null
      let status = 'mismatch'
      if (version === null) status = Object.hasOwn(optional, dependency) ? 'optional' : 'missing'
      else if (semver.satisfies(version, expected, { includePrerelease: true })) status = 'compatible'
      else if (excluded(expected, exclusions.get(dependency))) status = 'excluded'
      return { dependency, version, expected, status }
    })
  return { sdk: expo.version, packages }
}

export function printVersions({ sdk, packages }, say) {
  say('Expo SDK ' + sdk + ' — ' + packages.length + ' declared packages in the SDK map')
  for (const { dependency, version, expected, status } of packages) {
    say(dependency + ' ' + (version ?? 'not installed') + ' — expected ' + expected + ' (' + status + ')')
  }
}
