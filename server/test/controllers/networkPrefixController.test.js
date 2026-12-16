import assert from 'node:assert/strict'
import test from 'node:test'
import { createNetworkPrefixController } from '../../src/controllers/networkPrefixController.js'

const prefixId = '00000000-0000-4000-8000-000000000001'

test('returns Network Prefix collection envelope', async () => {
  const networkPrefixes = [{ id: prefixId }]
  const controller = createNetworkPrefixController({
    async listNetworkPrefixes() { return networkPrefixes },
  })
  let statusCode
  let responseBody
  const response = {
    setHeader() {},
    status(value) { statusCode = value; return this },
    json(value) { responseBody = value },
  }
  let forwardedError

  await controller.listNetworkPrefixes({}, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  assert.equal(statusCode, 200)
  assert.deepEqual(responseBody, { networkPrefixes })
})

test('returns Network Prefix detail and forwards failures without success response', async () => {
  const networkPrefix = { id: prefixId }
  const controller = createNetworkPrefixController({
    async getNetworkPrefix(id) {
      assert.equal(id, prefixId)
      return networkPrefix
    },
  })
  const response = {
    setHeader() {},
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { networkPrefix }) },
  }
  let forwardedError

  await controller.getNetworkPrefix({
    validated: { params: { prefixId } },
  }, response, (error) => { forwardedError = error })
  assert.equal(forwardedError, undefined)
  const failure = new Error('test failure')
  const failedController = createNetworkPrefixController({
    async getNetworkPrefix() { throw failure },
  })
  const failedResponse = {
    setHeader() {},
    status() { assert.fail('Failed requests must not send a success response') },
    json() { assert.fail('Failed requests must not send a response body') },
  }
  await failedController.getNetworkPrefix({
    validated: { params: { prefixId } },
  }, failedResponse, (error) => { forwardedError = error })
  assert.equal(forwardedError, failure)
})

test('write controller methods call their matching service operations', async () => {
  const calls = []
  const methods = [
    'createNetworkPrefix',
    'updateNetworkPrefix',
    'replaceNetworkPrefix',
    'retireNetworkPrefix',
  ]
  const controller = createNetworkPrefixController(Object.fromEntries(methods.map((method) => [
    method,
    async (...args) => {
      calls.push([method, ...args])
      return { operation: method }
    },
  ])))
  const response = {
    status(value) { this.statusCode = value; return this },
    json(value) { this.body = value; return this },
  }
  const auth = { userId: '00000000-0000-4000-8000-000000000002', role: 'admin' }
  const params = { prefixId }

  await controller.createNetworkPrefix({
    auth,
    validated: { body: { siteId: '00000000-0000-4000-8000-000000000003', prefix: '10.0.0.0/8' } },
  }, response, assert.fail)
  assert.equal(response.statusCode, 201)
  assert.deepEqual(response.body, { networkPrefix: { operation: 'createNetworkPrefix' } })
  await controller.updateNetworkPrefix({
    auth,
    validated: { params, body: { description: 'Updated' } },
  }, response, assert.fail)
  await controller.replaceNetworkPrefix({
    auth,
    validated: { params, body: { prefix: '10.0.0.0/8' } },
  }, response, assert.fail)
  await controller.retireNetworkPrefix({
    auth,
    validated: { params, body: {} },
  }, response, assert.fail)

  assert.deepEqual(calls.map(([method]) => method), methods)
  assert.equal(calls[0][2], auth)
  assert.equal(calls[1][1], prefixId)
  assert.equal(calls[2][1], prefixId)
  assert.equal(calls[3][1], prefixId)
})
