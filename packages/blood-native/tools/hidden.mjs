import { readFileSync, renameSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildWasm, replaceFile } from './compile.mjs'
import { inRepository } from './project.mjs'

const web = fileURLToPath(new URL('../web', import.meta.url))
const PAGE = '<!doctype html><meta charset="utf-8"><script src="hidden.js"></script>'

export function bundleHidden() {
  const { buildSync } = createRequire(import.meta.url)('esbuild')
  const { outputFiles } = buildSync({ entryPoints: [join(web, 'hidden.ts')], bundle: true, write: false, format: 'iife', target: 'es2020' })
  return outputFiles[0].text
}

const script = () => (inRepository ? bundleHidden() : readFileSync(join(web, 'hidden.js'), 'utf8'))

export function openHidden(project, buildAgain) {
  const program = join(project.work, 'hidden.wasm')
  let on = true

  function useJavaScript() {
    if (!on) return
    on = false
    buildAgain()
  }

  return {
    async build(reuse) {
      if (!on) return 0
      const compile = () => buildWasm(project, `hidden.${process.pid}.wasm`, ['--dev'])
      if (!reuse) {
        renameSync(await compile(), program)
        return statSync(program).size
      }
      let file
      const bytes = await reuse('wasm', async () => {
        file = await compile()
        return readFileSync(file)
      })
      if (file) renameSync(file, program)
      else replaceFile(program, bytes)
      return bytes.length
    },
    serve(request, response) {
      const send = (type, body, status = 200) => {
        response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' })
        response.end(body)
      }
      try {
        switch (new URL(request.url, 'http://localhost').pathname) {
          case '/blood-native/':
            return send('text/html; charset=utf-8', PAGE)
          case '/blood-native/hidden.js':
            return send('text/javascript; charset=utf-8', script())
          case '/blood-native/app.wasm':
            return send('application/wasm', readFileSync(program))
          case '/blood-native/javascript':
            useJavaScript()
            return send('text/plain', '')
        }
        send('text/plain', 'Not found', 404)
      } catch (error) {
        send('text/plain; charset=utf-8', error.message, 500)
      }
    },
  }
}
