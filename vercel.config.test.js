import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const config = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'))
const viteConfigSource = readFileSync(new URL('./vite.config.js', import.meta.url), 'utf8')

test('security headers cover Frontend and Backend paths at the Vercel layer', () => {
  const globalHeaders = config.headers.find(({ source }) => source === '/(.*)')
  assert.ok(globalHeaders)

  const headers = Object.fromEntries(
    globalHeaders.headers.map(({ key, value }) => [key.toLowerCase(), value]),
  )

  assert.equal(headers['x-content-type-options'], 'nosniff')
  assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin')
  assert.equal(headers['x-frame-options'], 'DENY')
  assert.equal(headers['permissions-policy'], 'camera=(), microphone=(), geolocation=()')
  assert.equal(headers['strict-transport-security'], 'max-age=31536000')
})

test('Vercel security headers do not define API cache policy', () => {
  const cachePolicyHeaders = config.headers
    .flatMap(({ headers: configuredHeaders = [] }) =>
      configuredHeaders.map(({ key }) => key.toLowerCase()))
    .filter((name) => name === 'cache-control' || name === 'pragma')

  assert.deepEqual(cachePolicyHeaders, [])
})

test('HSTS remains outside the local Vite development server configuration', () => {
  assert.doesNotMatch(viteConfigSource, /Strict-Transport-Security/i)
})

test('approved Service routing remains API-first with the Frontend fallback last', () => {
  assert.deepEqual(
    config.rewrites.map(({ source, destination }) => [source, destination.service]),
    [['/api/(.*)', 'backend'], ['/(.*)', 'frontend']],
  )
  assert.equal(config.services.frontend.rewrites[0].destination, '/index.html')
  assert.equal(config.services.backend.root, 'server/')
  assert.equal(config.services.backend.entrypoint, 'src/app.js')
})
