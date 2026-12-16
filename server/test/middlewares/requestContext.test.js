import assert from 'node:assert/strict'
import test from 'node:test'
import { attachRequestContext } from '../../src/middlewares/requestContext.js'

test('creates a server-owned Request ID and overwrites caller-controlled values', () => {
  const request = {
    requestId: 'caller-controlled-id',
    headers: { 'x-request-id': 'header-controlled-id' },
  }
  let nextCalled = false

  attachRequestContext(request, {}, () => { nextCalled = true })

  assert.equal(nextCalled, true)
  assert.match(request.requestId, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i)
  assert.notEqual(request.requestId, 'caller-controlled-id')
  assert.notEqual(request.requestId, request.headers['x-request-id'])
})
