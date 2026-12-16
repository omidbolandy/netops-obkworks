import assert from 'node:assert/strict'
import test from 'node:test'
import { isValidMacAddress } from '../../src/utils/macAddress.js'

test('accepts PostgreSQL macaddr input formats', () => {
  for (const address of [
    '08:00:2b:01:02:03',
    '08-00-2b-01-02-03',
    '08002b:010203',
    '08002b-010203',
    '0800.2b01.0203',
    '0800-2b01-0203',
    '08002b010203',
  ]) {
    assert.equal(isValidMacAddress(address), true, address)
  }
})

test('rejects malformed or non-string MAC addresses', () => {
  for (const address of ['08:00:2b:01:02', '08002b:01020g', ' 08:00:2b:01:02:03 ', '', null, 123]) {
    assert.equal(isValidMacAddress(address), false)
  }
})
