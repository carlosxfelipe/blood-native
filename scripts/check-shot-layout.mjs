import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { horizontalOverflow } from './shot-layout.mjs'

const template = await readFile(new URL('../packages/blood-native/web/page.html', import.meta.url), 'utf8')
const css = template.split('<style>')[1].split('</style>')[0]
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage()
  await page.setContent(`<style>${css}</style>
    <section id="row" style="display:flex;width:240px">
      <div class="bn-text" style="flex:1">${'word'.repeat(40)}</div><button>Submit</button>
    </section>`)
  const row = page.locator('#row')
  assert.deepEqual(await row.evaluate(horizontalOverflow), [])
  await page.locator('.bn-text').evaluate(el => { el.style.minWidth = 'auto' })
  const [issue] = await row.evaluate(horizontalOverflow)
  assert.equal(issue.label, 'row')
  assert.ok(issue.required > issue.available)
  await row.evaluate(el => { el.style.overflowX = 'auto' })
  assert.deepEqual(await row.evaluate(horizontalOverflow), [])
} finally {
  await browser.close()
}
