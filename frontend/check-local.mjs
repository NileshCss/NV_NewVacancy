import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'

const origin = 'http://localhost:' + (process.env.PORT || 5000)
async function check(path, type, status = 200) {
  const response = await fetch(new URL(path, origin), { redirect: 'error' })
  assert.equal(response.status, status, path)
  assert.match(response.headers.get('content-type') || '', type, path)
  const body = await response.text()
  assert.ok(body.length, path)
  console.log(status, path, body.length)
  return body
}

const html = await check('/', /text\/html/)
assert.match(html, /India's Job Portal/)
assert.equal(await check('/login', /text\/html/), html)
assert.equal(await check('/cv', /text\/html/), html)
const usHtml = await check('/us-2027', /text\/html/)
assert.match(usHtml, /<title>Class of 2027 US Student Workspace · NewVacancy<\/title>/)
assert.match(usHtml, /rel="canonical" href="https:\/\/www\.newvacancy\.live\/us-2027"/)
assert.match(usHtml, /property="og:title" content="Class of 2027 US Student Workspace · NewVacancy"/)
if (existsSync(new URL('./node_modules/.local-dist/local-demo.html', import.meta.url))) {
  assert.match(await check('/us-2027-offline', /text\/html/), /US student demo/)
}
for (const ext of ['js', 'css']) {
  const asset = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)]
    .find(([, url]) => url.endsWith('.' + ext))
  assert.ok(asset, ext)
  const body = await check(asset[1], ext === 'js' ? /javascript/ : /text\/css/)
  if (ext === 'css') {
    assert.match(body, /\.login-page \.form-submit\s*\{[^}]*background:\s*#f69a59/i)
    assert.match(body, /\.login-page \.form-submit:hover/)
    console.log('Login orange and hover styles present')
  }
}
assert.equal(JSON.parse(await check('/health', /json/)).status, 'ok')
await check('/api/missing-route', /json/, 404)
await check('/api/admin/users', /json/, 401)
