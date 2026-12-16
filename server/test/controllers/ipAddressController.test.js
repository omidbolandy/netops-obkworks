import assert from 'node:assert/strict'
import test from 'node:test'
import { createIpAddressController } from '../../src/controllers/ipAddressController.js'

const ipAddressId = '00000000-0000-4000-8000-000000000001'

test('returns IP Address collection envelope', async () => {
  const ipAddresses = [{ id: ipAddressId }]
  const controller = createIpAddressController({
    async listIpAddresses() { return ipAddresses },
  })
  let statusCode
  let responseBody
  const response = {
    setHeader() {},
    status(value) { statusCode = value; return this },
    json(value) { responseBody = value },
  }
  let forwardedError

  await controller.listIpAddresses({}, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  assert.equal(statusCode, 200)
  assert.deepEqual(responseBody, { ipAddresses })
})

test('returns IP Address detail and forwards service errors', async () => {
  const ipAddress = { id: ipAddressId }
  const controller = createIpAddressController({
    async getIpAddress(id) {
      assert.equal(id, ipAddressId)
      return ipAddress
    },
  })
  const response = {
    setHeader() {},
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { ipAddress }) },
  }
  let forwardedError

  await controller.getIpAddress({
    validated: { params: { ipAddressId } },
  }, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  const failure = new Error('test failure')
  const failedController = createIpAddressController({
    async getIpAddress() { throw failure },
  })
  await failedController.getIpAddress({
    validated: { params: { ipAddressId } },
  }, {
    setHeader() {},
    status() { assert.fail('Failed requests must not send a success response') },
    json() { assert.fail('Failed requests must not send a response body') },
  }, (error) => { forwardedError = error })
  assert.equal(forwardedError, failure)
})

test('write controller methods call Create and Update services with validated input', async () => {
  const calls = []
  const controller = createIpAddressController({
    async createIpAddress(...args) {
      calls.push(['createIpAddress', ...args])
      return { id: ipAddressId }
    },
    async updateIpAddress(...args) {
      calls.push(['updateIpAddress', ...args])
      return { id: ipAddressId }
    },
  })
  const response = {
    status(value) { this.statusCode = value; return this },
    json(value) { this.body = value; return this },
  }
  const auth = { userId: '00000000-0000-4000-8000-000000000002', role: 'admin' }

  await controller.createIpAddress({
    auth,
    validated: { body: { prefixId: '00000000-0000-4000-8000-000000000003', address: '192.0.2.1' } },
  }, response, assert.fail)
  assert.equal(response.statusCode, 201)
  await controller.updateIpAddress({
    auth,
    validated: { params: { ipAddressId }, body: { description: 'Updated' } },
  }, response, assert.fail)

  assert.deepEqual(calls.map(([method]) => method), ['createIpAddress', 'updateIpAddress'])
  assert.equal(calls[0][2], auth)
  assert.equal(calls[1][1], ipAddressId)
})
