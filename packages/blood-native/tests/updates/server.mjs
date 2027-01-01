import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const directory = process.argv[2]
const platform = process.argv[3] ?? 'ios'
const port = Number(process.argv[4] ?? 23873)
if (!directory || !['ios', 'android'].includes(platform) || !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('Usage: node server.mjs <Expo export directory> [ios|android] [port]')
}
const { bundle, assets } = JSON.parse(readFileSync(join(directory, 'metadata.json'), 'utf8')).fileMetadata[platform]
const files = new Map()
const origin = 'http://127.0.0.1:' + port

function asset(path, contentType, fileExtension) {
  const data = readFileSync(join(directory, path))
  const hash = createHash('sha256').update(data).digest('base64url')
  const route = '/asset/' + hash
  files.set(route, { contentType, data })
  return { key: hash, hash, url: origin + route, contentType, fileExtension }
}

const manifest = {
  id: randomUUID(),
  runtimeVersion: 'test-1',
  launchAsset: asset(bundle, 'application/javascript', '.bundle'),
  assets: assets.map(({ path, ext }) => asset(path, 'application/octet-stream', '.' + ext)),
  metadata: {},
  extra: {},
}

createServer((request, response) => {
  const file = files.get(request.url)
  if (file) {
    console.log(request.url, file.data.length)
    response.writeHead(200, { 'content-type': file.contentType })
    return response.end(file.data)
  }
  if (request.url !== '/manifest' || request.headers['expo-platform'] !== platform
    || request.headers['expo-runtime-version'] !== manifest.runtimeVersion) {
    response.writeHead(404)
    return response.end()
  }
  manifest.createdAt ??= new Date().toISOString()
  const rollback = request.headers['expo-current-update-id'] === manifest.id
  const part = rollback ? 'directive' : 'manifest'
  const item = rollback ? { type: 'rollBackToEmbedded', parameters: { commitTime: new Date().toISOString() } } : manifest
  const boundary = randomUUID()
  console.log(part, item.type ?? item.id)
  response.writeHead(200, {
    'cache-control': 'no-store',
    'expo-protocol-version': '1',
    'expo-sfv-version': '0',
    'content-type': 'multipart/mixed; boundary=' + boundary,
  })
  response.end([
    '--' + boundary,
    'Content-Disposition: form-data; name="' + part + '"',
    'Content-Type: application/json',
    '',
    JSON.stringify(item),
    '--' + boundary + '--',
    '',
  ].join('\r\n'))
}).listen(port, '127.0.0.1', () => console.log(origin + '/manifest'))
