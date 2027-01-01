import { horizontalOverflow } from './shot-layout.mjs'
import { gallery } from './shot-gallery.mjs'
import { chromium } from 'playwright-core'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { openProject } from '../packages/blood-native/tools/project.mjs'
import { exportWeb } from '../packages/blood-native/tools/web.mjs'

const { values, positionals: args } = parseArgs({
  allowPositionals: true,
  options: {
    'round-trip': { type: 'boolean' },
    'check-layout': { type: 'boolean' },
    gallery: { type: 'boolean' },
    landscape: { type: 'boolean' },
    store: { type: 'boolean' },
    locale: { type: 'string', multiple: true },
  },
})
const roundTrip = values['round-trip']
const locales = values.locale ? Intl.getCanonicalLocales(values.locale) : [undefined]
const [folder = 'examples/counter', output = '.shots', ...taps] = args
if (roundTrip && taps.length < 2) throw Error('Supply the tap labels for the action and its undo.')
const root = await mkdtemp(join(tmpdir(), 'blood-shots-'))
const origin = 'https://preview.invalid'
const sizes = values.store
  ? [[440, 956, 3], [360, 640, 3], [1032, 1376, 2]]
  : [[320, 568, 1], [393, 852, 1], [430, 932, 1]]
if (values.landscape) sizes.push(...sizes.map(([width, height, scale]) => [height, width, scale]))
const captures = []
const failures = []
let browser
try {
  await exportWeb(openProject(resolve(folder)), root)
  const files = new Map()
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    files.set('/' + path.slice(root.length + 1).replaceAll('\\', '/'), path)
  }
  await mkdir(output, { recursive: true })
  browser = await chromium.launch({ channel: 'chrome' })
  for (const locale of locales) for (const [width, height, scale] of sizes) {
    for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width, height }, locale, deviceScaleFactor: scale, colorScheme, serviceWorkers: 'block' })
      page.setDefaultTimeout(10000)
      const errors = []
      page.on('pageerror', error => errors.push(error))
      await page.route('**/*', route => {
        const url = new URL(route.request().url())
        const path = url.origin === origin && files.get(decodeURIComponent(url.pathname))
        return path ? route.fulfill({ path }) : route.abort()
      })
      await page.goto(origin + '/index.html')
      await page.locator('#app > *, #problem:not([hidden])').first().waitFor({ state: 'attached' })
      let initial
      let changed = false
      for (let step = 0; step <= taps.length; step++) {
        if (step) await page.locator('#app').getByText(taps[step - 1], { exact: true }).click()
        await page.evaluate(async () => {
          await document.fonts.ready
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
        })
        if (errors.length) throw errors[0]
        if (await page.locator('#problem').isVisible()) throw Error(await page.locator('#problem').innerText())
        const prefix = locale ? locale + '-' : ''
        const file = prefix + width * scale + 'x' + height * scale + '-' + colorScheme + '-' + step + '.png'
        const path = join(output, file)
        const image = await page.screenshot({ path, animations: 'disabled' })
        if (image.readUInt32BE(16) !== width * scale || image.readUInt32BE(20) !== height * scale) {
          throw Error('Unexpected PNG dimensions in ' + path)
        }
        initial ??= image
        changed ||= !image.equals(initial)
        if (roundTrip && step === taps.length) {
          if (!changed) throw Error('No visual change in ' + path)
          if (!image.equals(initial)) throw Error('The screen did not return to its first frame in ' + path)
        }
        if (values['check-layout']) {
          const issues = await page.locator('#app').evaluate(horizontalOverflow)
          for (const { label, available, required } of issues) {
            failures.push(file + ' · ' + label + ' needs ' + required + 'px, has ' + available + 'px')
          }
        }
        captures.push({ file, width, height, scale, locale, colorScheme, step })
        console.log(path)
      }
      await page.close()
    }
  }
  if (values.gallery) await gallery(output, captures, taps)
  if (failures.length) throw Error('Horizontal overflow in preview\n' + failures.join('\n'))
} finally {
  await browser?.close()
  await rm(root, { recursive: true, force: true })
}
