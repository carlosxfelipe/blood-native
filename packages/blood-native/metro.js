const { execFileSync } = require('node:child_process')
const { existsSync, mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const REACT_EVENTS = 'react-native/Libraries/ReactNative/FabricUIManager'

function withBloodNative(config, options = {}) {
  const root = config.projectRoot ?? process.cwd()
  const work = join(root, '.blood-native')
  const development = join(work, 'app.js')
  const release = join(work, 'app.release.js')
  mkdirSync(work, { recursive: true })
  for (const file of [development, release]) if (!existsSync(file)) writeFileSync(file, 'module.exports = {}\n')

  const exporting = process.argv.some((word) => /^(export|bundle)/.test(word))
  const ready = exporting ? Promise.resolve() : start(root, development, options)
  let released = false
  const buildRelease = () => {
    if (released) return
    released = true
    execFileSync(process.execPath, [join(__dirname, 'tools/build-script.mjs'), root], { stdio: 'inherit' })
  }

  const previous = config.resolver?.resolveRequest
  return {
    ...config,
    watchFolders: [...(config.watchFolders ?? []), work],
    serializer: {
      ...config.serializer,
      getModulesRunBeforeMainModule(entryPoint) {
        const modules = config.serializer?.getModulesRunBeforeMainModule?.(entryPoint) ?? []
        return [require.resolve('./src/react-events-preload.ts'), ...modules]
      },
    },
    resolver: {
      ...config.resolver,
      resolveRequest(context, name, platform) {
        if (name === 'blood-native/app') {
          const live = context.dev && !exporting
          if (!live) buildRelease()
          return { type: 'sourceFile', filePath: live ? development : release }
        }
        const target = name === 'blood-native/react-events' ? REACT_EVENTS : name
        return (previous ?? context.resolveRequest)(context, target, platform)
      },
    },
    server: {
      ...config.server,
      enhanceMiddleware(middleware, server) {
        const next = config.server?.enhanceMiddleware?.(middleware, server) ?? middleware
        return (request, response, done) => {
          const url = request.url ?? ''
          const ours = url.startsWith('/blood-native/')
          if (!ours && !/\.bundle\b/.test(url)) return next(request, response, done)
          ready.then((hidden) => (ours && hidden ? hidden.serve(request, response) : next(request, response, done)))
        }
      },
    },
  }
}

async function start(root, output, options) {
  const { paint } = await import('./tools/color.mjs')
  const { openProject, syncProject, bloodFiles, inRepository, libraryRoot } = await import('./tools/project.mjs')
  const { buildScript, errorModule, replaceFile, BloodError, recentBuilds } = await import('./tools/compile.mjs')
  const { watchFolder } = await import('./tools/watch.mjs')
  const project = openProject(root)
  const say = (line) => console.log(`${paint('red', 'blood')} ${line}`)
  const hidden = project.options.engine === 'hidden-browser' ? (await import('./tools/hidden.mjs')).openHidden(project, build) : null

  const cache = recentBuilds()
  let building = false
  let again = false
  async function build() {
    if (building) {
      again = true
      return
    }
    building = true
    const from = Date.now()
    try {
      const { hash, cacheable } = syncProject(project)
      const reuse = cacheable ? cache.forSource(hash) : undefined
      const wasm = (await hidden?.build(reuse)) ?? 0
      const { size } = await buildScript(project, { hash, wasm: wasm > 0 }, reuse)
      if (process.env.BLOOD_SAVE_BENCH) say(`SAVE built ${hash} ${((Date.now() - from) / 1000).toFixed(3)}`)
      say(`built in ${((Date.now() - from) / 1000).toFixed(1)} s (${Math.round((wasm + size) / 1024)} KB)`)
    } catch (error) {
      const message = error instanceof BloodError ? error.message : String(error?.stack ?? error)
      say(`could not build\n${message}`)
      replaceFile(output, errorModule(message))
    }
    building = false
    if (again) {
      again = false
      await build()
    }
  }

  if (process.env.CI || options.watch === false) {
    await build()
    return hidden
  }
  let timer
  for (const folder of inRepository ? [project.app, libraryRoot()] : [project.app]) {
    watchFolder(folder, (name) => {
      if (!name?.endsWith('.blood')) return
      cache.changed()
      clearTimeout(timer)
      timer = setTimeout(build, 40)
    }, (error) => say(String(error?.stack ?? error)))
  }
  await build()
  say(`watching ${bloodFiles(project.app).length} files in ${project.options.app}/`)
  return hidden
}

module.exports = { withBloodNative }
