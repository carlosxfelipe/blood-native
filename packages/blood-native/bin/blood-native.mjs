#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { paint } from '../tools/color.mjs'
import { openProject, syncProject } from '../tools/project.mjs'

const HELP = `Write iOS and Android apps in Blood.

  blood-native new <folder>     make a new app
    --from <address>            start from an app that was shared with --copy
  blood-native test [...]       run the app's tests with blood test
  blood-native start [--offline] [--ios | --android]   start the installed Expo CLI
  blood-native web              open the app in a browser, reloads when you save
  blood-native export <folder>  write the browser version to a folder
  blood-native verify --structure    check view keys and navigation children without a rule file
  blood-native verify [rules.json]   search for a broken UI expectation and write a regression test (--out file)
  blood-native share            preview the GitHub Pages destination and files
    --publish                   publish the browser version on GitHub Pages
    --picture <file>            the picture that a chat shows with the link
    --copy                      let people read the code and make their own copy
    --out <folder> --url <address>  write it for another host instead
  blood-native replay <trace|-> replay a UI trace from file or stdin (--expect-text value, --minimize, --out file or --mcp)
    --explore <count>           try up to 64 orders and shrink a failing one
    --seed <n> --prefix <n>     repeat a search and keep initial steps in order
  blood-native eas --check [--profile NAME]  check native build profiles locally
  blood-native eas [--apply]    preview or create EAS build profiles and worker hook
  blood-native expo-audit [--json]  match declared Expo packages to typed recipes
  blood-native expo-audit --versions [--json]  check installed packages against the local Expo SDK
  blood-native expo-audit --check <names...>  check generated files and dependencies
  blood-native add --list       show typed Expo bindings and their packages
  blood-native add battery      install expo-battery and write typed bindings
  blood-native add network      read connectivity and listen for changes
  blood-native add accelerometer  listen for motion with expo-sensors
  --dry-run                     for add: show the changes without making them
  blood-native module <json>    print a typed Blood module from a contract
    --check <file>              fail if the generated file is missing or stale
  blood-native migrate --from <version> --to <version>   preview app source changes
    --pass <name>               preview a compiler pass instead of a version change
    --apply                     write the reviewed changes
  blood-native doctor           check what this computer needs
  blood-native sync             write the Blood workspace, for your editor

  Options
  --project <folder>            the app to work on (this folder)
  --port <number>               for web (4800) or Expo start
  --no-install                  for new: do not run npm install
  --help, -h                    print this help
  --version, -v                 print the library version

Run the app on a phone or a simulator with Expo:

  npx expo start                Expo Go or your own build
  npx expo run:ios              build and open on iOS
  npx expo run:android          build and open on Android
`

const [command = 'help', ...rest] = process.argv.slice(2)
const say = (line = '') => console.log(line)

const commands = {
  async start() {
    const { values } = parseArgs({
      args: rest,
      options: {
        project: { type: 'string', default: '.' }, port: { type: 'string' },
        offline: { type: 'boolean' }, ios: { type: 'boolean' }, android: { type: 'boolean' },
      },
    })
    if (values.ios && values.android) throw new Error('Choose either --ios or --android.')
    const args = ['start']
    if (values.offline) args.push('--localhost')
    if (values.ios) args.push('--ios')
    if (values.android) args.push('--android')
    if (values.port !== undefined) args.push('--port', String(portFrom(values.port)))
    const project = openProject(resolve(values.project))
    const { createRequire } = await import('node:module')
    const { execFileSync } = await import('node:child_process')
    const local = createRequire(resolve(project.root, 'package.json'))
    let manifest
    try {
      manifest = local.resolve('expo/package.json')
    } catch {
      throw new Error('Install Expo in this app before starting Metro.')
    }
    const bin = JSON.parse(readFileSync(manifest, 'utf8')).bin
    const cli = resolve(manifest, '..', typeof bin === 'string' ? bin : bin.expo)
    syncProject(project)
    const env = values.offline ? { ...process.env, EXPO_OFFLINE: '1' } : process.env
    execFileSync(process.execPath, [cli, ...args], { cwd: project.root, env, stdio: 'inherit' })
  },
  async new() {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      allowNegative: true,
      options: { install: { type: 'boolean', default: true }, from: { type: 'string' } },
    })
    if (!positionals[0]) throw new Error('Name the folder: blood-native new my-app')
    const { createApp } = await import('../tools/create.mjs')
    const { fetchSource } = await import('../tools/source.mjs')
    const folder = resolve(positionals[0])
    const source = values.from && (await fetchSource(values.from))
    createApp(folder, { install: values.install, say, source })
    say(`\nMade ${basename(folder)}. Next:\n\n  cd ${quoted(positionals[0])}${values.install ? '' : '\n  npm install'}\n  npx expo start\n`)
  },

  async eas() {
    const { checkEas, configureEas, setupWorker } = await import('../tools/eas.mjs')
    if (rest.length === 1 && rest[0] === '--worker') return setupWorker()
    const { values } = parseArgs({
      args: rest,
      options: {
        project: { type: 'string', default: '.' }, apply: { type: 'boolean' },
        check: { type: 'boolean' }, profile: { type: 'string' },
      },
    })
    if (values.check && values.apply) throw new Error('Choose either --apply or --check.')
    if (values.check) return checkEas(resolve(values.project), values.profile, say)
    if (values.profile !== undefined) throw new Error('Use --profile with --check.')
    configureEas(resolve(values.project), values.apply, say)
  },

  async 'expo-audit'() {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { project: { type: 'string', default: '.' }, json: { type: 'boolean' }, check: { type: 'boolean' }, versions: { type: 'boolean' } },
    })
    const { auditExpo, printAudit, checkBindings, checkVersions, printVersions } = await import('../tools/expo-audit.mjs')
    if (values.versions) {
      if (values.check || positionals.length) throw new Error('Usage: blood-native expo-audit --versions [--json]')
      const report = checkVersions(resolve(values.project))
      if (values.json) say(JSON.stringify(report, null, 2))
      else printVersions(report, say)
      if (report.packages.some(item => item.status === 'missing' || item.status === 'mismatch')) process.exitCode = 1
      return
    }
    if (!!values.check !== (positionals.length > 0)) throw new Error('Usage: blood-native expo-audit [--check <names...>] [--json]')
    if (values.check) {
      const checks = checkBindings(resolve(values.project), positionals)
      if (values.json) say(JSON.stringify(checks, null, 2))
      else for (const item of checks) say(item.file + ' — ' + item.status + (item.declared ? '' : ', missing dependency ' + item.dependency))
      if (checks.some(item => !item.declared || item.status !== 'current')) process.exitCode = 1
      return
    }
    const report = auditExpo(resolve(values.project))
    if (values.json) say(JSON.stringify(report, null, 2))
    else printAudit(report, say)
  },

  async add() {
    const { addBinding, listBindings } = await import('../tools/add.mjs')
    if (rest.length === 1 && rest[0] === '--list') {
      for (const { name, dependency } of listBindings()) say(name.padEnd(24) + ' ' + dependency)
      return
    }
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { project: { type: 'string', default: '.' }, 'dry-run': { type: 'boolean', default: false } },
    })
    if (positionals.length !== 1 || !positionals[0]) {
      throw new Error('Usage: blood-native add <name> [--dry-run] [--project <folder>] or blood-native add --list')
    }
    addBinding(positionals[0], resolve(values.project), values['dry-run'], say)
  },

  async migrate() {
    const { values } = parseArgs({
      args: rest,
      options: {
        project: { type: 'string', default: '.' },
        from: { type: 'string' }, to: { type: 'string' },
        pass: { type: 'string' }, apply: { type: 'boolean' },
      },
    })
    const { migrate } = await import('../tools/migrate.mjs')
    migrate(values)
  },

  async module() {
    const { printModule } = await import('../tools/module.mjs')
    printModule(rest)
  },

  async verify() {
    const { runVerify } = await import('../tools/verify.mjs')
    runVerify(rest)
  },

  async replay() {
    const { runReplay } = await import('../tools/replay.mjs')
    await runReplay(rest)
  },

  async test() {
    const { runTests } = await import('../tools/test.mjs')
    const at = rest.indexOf('--project')
    const [, folder = '.'] = at < 0 ? [] : rest.splice(at, 2)
    const project = openProject(resolve(folder))
    syncProject(project)
    process.exitCode = runTests(project, rest)
  },

  async web() {
    const { values } = options()
    const port = portFrom(values.port)
    const { serveWeb } = await import('../tools/web.mjs')
    await serveWeb(openProject(resolve(values.project)), port, (line) => say(`${paint('red', 'blood')} ${line}`))
    say(`${paint('red', 'blood')} open http://localhost:${port}`)
  },

  async export() {
    const { values, positionals } = options()
    if (!positionals[0]) throw new Error('Name the folder: blood-native export dist')
    const { exportWeb } = await import('../tools/web.mjs')
    await exportWeb(openProject(resolve(values.project)), resolve(positionals[0]))
    say(`Wrote ${positionals[0]}`)
  },

  async share() {
    const { values } = parseArgs({
      args: rest,
      options: {
        project: { type: 'string', default: '.' },
        out: { type: 'string' }, url: { type: 'string' },
        publish: { type: 'boolean', default: false }, picture: { type: 'string' }, copy: { type: 'boolean', default: false },
      },
    })
    const { share } = await import('../tools/share.mjs')
    const paths = { out: values.out && resolve(values.out), picture: values.picture && resolve(values.picture) }
    await share(openProject(resolve(values.project)), { ...values, ...paths }, say)
  },

  async doctor() {
    const { examine } = await import('../tools/doctor.mjs')
    process.exitCode = examine(say) ? 0 : 1
  },

  sync() {
    const { values } = options()
    const { hash } = syncProject(openProject(resolve(values.project)))
    say(`Workspace written, sources ${hash}`)
  },

  help() {
    say(HELP)
  },
}

function options() {
  return parseArgs({
    args: rest,
    allowPositionals: true,
    options: { project: { type: 'string', default: '.' }, port: { type: 'string', default: '4800' } },
  })
}

function quoted(path) {
  return /\s/.test(path) ? `"${path}"` : path
}

function portFrom(text) {
  const port = Number(text)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`--port must be a number from 1 to 65535, and is "${text}".`)
  return port
}

function hasFlag(args, long, short) {
  const end = args.indexOf('--')
  return (end < 0 ? args : args.slice(0, end)).some((arg) => arg === long || arg === short)
}

try {
  const name = command.replace(/^--?/, '')
  const run = Object.hasOwn(commands, name) ? commands[name] : undefined
  if (command === '--version' || command === '-v' || (run && name !== 'test' && hasFlag(rest, '--version', '-v'))) {
    say(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version)
  } else if (command === '--help' || command === '-h') {
    commands.help()
  } else if (!run) {
    throw new Error(`There is no command "${command}".\n\n${HELP}`)
  } else if (name !== 'test' && hasFlag(rest, '--help', '-h')) {
    commands.help()
  } else {
    await run()
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
