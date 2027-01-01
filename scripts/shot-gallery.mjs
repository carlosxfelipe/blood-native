import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export async function gallery(output, captures, taps) {
  const steps = ['Initial screen', ...taps].map((label, i) =>
    `<option value="${i}">${i} · ${escape(label)}</option>`).join('')
  const cards = captures.map(({ file, width, height, scale, locale, colorScheme, step }) => {
    const label = `${width} × ${height} · ${colorScheme} · ${locale || 'default'}`
    return `<figure data-step="${step}" ${step ? 'hidden' : ''}>
      <figcaption>${label} <small>${scale}×</small></figcaption>
      <a href="${file}" target="_blank" rel="noopener"><img alt="${label}" width="${width}" height="${height}" loading="lazy" src="${file}"></a>
    </figure>`
  }).join('\n')
  await writeFile(join(output, 'comparison.html'), `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blood Native · Preview comparison</title>
<style>
:root{color-scheme:dark;font:15px system-ui;background:#131416;color:#f5f5f5}
body{margin:0}header{display:flex;gap:16px;align-items:center;justify-content:space-between;flex-wrap:wrap;
position:sticky;top:0;padding:16px 4vw;background:#1b1c20;border-bottom:1px solid #383a40}
h1{font-size:18px;margin:0}select{font:inherit;max-width:62vw;padding:6px;margin-left:8px}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,265px),1fr));gap:28px;padding:24px 4vw}
figure{margin:0}figcaption{margin-bottom:10px;font-variant-numeric:tabular-nums}
small{float:right;color:#ccc}img{width:100%;height:auto;outline:1px solid #41434a;border-radius:9px}
</style><header><h1>Preview comparison</h1><label>Step<select>${steps}</select></label></header>
<main>${cards}</main>
<script>
const step = document.querySelector('select')
function update() {
  for (const card of document.querySelectorAll('figure')) card.hidden = card.dataset.step !== step.value
}
step.addEventListener('change', update)
update()
</script></html>\n`)
}
