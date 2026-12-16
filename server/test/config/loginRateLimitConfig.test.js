import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseLoginRateLimitKeys } from '../../src/config/env.js'

const envModuleUrl = pathToFileURL(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/config/env.js'),
).href

test('requires a 32-byte hexadecimal HMAC key and validates a distinct optional previous key', () => {
  const key = 'ab'.repeat(32)
  const previous = 'cd'.repeat(32)
  assert.deepEqual(parseLoginRateLimitKeys(key.toUpperCase(), previous.toUpperCase()), {
    currentKey: key,
    previousKey: previous,
  })
  assert.deepEqual(parseLoginRateLimitKeys(key, undefined), {
    currentKey: key,
    previousKey: null,
  })

  for (const invalid of [undefined, '', 'not-a-key', 'ab'.repeat(31), 'ab'.repeat(33)]) {
    assert.throws(
      () => parseLoginRateLimitKeys(invalid, null),
      /AUTH_RATE_LIMIT_HMAC_KEY must be a 32-byte/,
    )
  }
  assert.throws(
    () => parseLoginRateLimitKeys(key, '12'.repeat(31)),
    /AUTH_RATE_LIMIT_HMAC_PREVIOUS_KEY must be a 32-byte/,
  )
  assert.throws(
    () => parseLoginRateLimitKeys(key, key.toUpperCase()),
    /must differ from the current key/,
  )
})

test('fails during module startup when the required HMAC key is missing', () => {
  const workingDirectory = mkdtempSync(path.join(os.tmpdir(), 'obk-auth-key-config-'))
  const environment = {}
  for (const key of ['PATH', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP']) {
    if (process.env[key] !== undefined) environment[key] = process.env[key]
  }
  environment.NODE_ENV = 'test'

  try {
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', `await import(${JSON.stringify(envModuleUrl)})`],
      {
        cwd: workingDirectory,
        env: environment,
        encoding: 'utf8',
        timeout: 10_000,
        windowsHide: true,
      },
    )
    assert.ifError(result.error)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /AUTH_RATE_LIMIT_HMAC_KEY must be a 32-byte/)
    assert.doesNotMatch(result.stderr, /[a-f0-9]{64}/i)
  } finally {
    rmSync(workingDirectory, { recursive: true, force: true })
  }
})
