import assert from 'node:assert/strict'
import { test } from 'node:test'
import viteConfig from './vite.config.js'

test('Frontend build exposes only VITE_-prefixed variables and needs no local HTTPS files', () => {
  const previousLocalAppData = process.env.LOCALAPPDATA
  delete process.env.LOCALAPPDATA

  try {
    const config = viteConfig({ command: 'build', mode: 'production' })

    assert.equal(config.envPrefix, 'VITE_')
    assert.equal(Object.hasOwn(config, 'define'), false)
    assert.equal(Object.hasOwn(config, 'server'), false)
  } finally {
    if (previousLocalAppData === undefined) {
      delete process.env.LOCALAPPDATA
    } else {
      process.env.LOCALAPPDATA = previousLocalAppData
    }
  }
})
