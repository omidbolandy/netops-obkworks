import assert from 'node:assert/strict'
import test from 'node:test'
import { createInterfaceController } from '../../src/controllers/interfaceController.js'

const interfaceId = '00000000-0000-4000-8000-000000000001'

test('returns Interface collection envelope', async () => {
  const interfaces = [{ id: interfaceId }]
  const controller = createInterfaceController({
    async listInterfaces() { return interfaces },
  })
  let statusCode
  let responseBody
  const response = {
    setHeader() {},
    status(value) { statusCode = value; return this },
    json(value) { responseBody = value },
  }
  let forwardedError

  await controller.listInterfaces({}, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  assert.equal(statusCode, 200)
  assert.deepEqual(responseBody, { interfaces })
})

test('returns Interface detail and forwards failures without success response', async () => {
  const networkInterface = { id: interfaceId }
  const controller = createInterfaceController({
    async getInterface(id) {
      assert.equal(id, interfaceId)
      return networkInterface
    },
  })
  const response = {
    setHeader() {},
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { interface: networkInterface }) },
  }
  let forwardedError

  await controller.getInterface({
    validated: { params: { interfaceId } },
  }, response, (error) => { forwardedError = error })
  assert.equal(forwardedError, undefined)

  const failure = new Error('test failure')
  const failedController = createInterfaceController({
    async getInterface() { throw failure },
  })
  const failedResponse = {
    setHeader() {},
    status() { assert.fail('Failed requests must not send a success response') },
    json() { assert.fail('Failed requests must not send a response body') },
  }
  await failedController.getInterface({
    validated: { params: { interfaceId } },
  }, failedResponse, (error) => { forwardedError = error })
  assert.equal(forwardedError, failure)
})

test('returns Create and Update envelopes using only the validated body and trusted Session', async () => {
  const actor = {
    userId: '00000000-0000-4000-8000-000000000002',
    role: 'network-engineer',
  }
  const input = { deviceId: '00000000-0000-4000-8000-000000000003', name: 'Ethernet1' }
  const networkInterface = { id: interfaceId, name: 'Ethernet1' }
  const controller = createInterfaceController({
    async createInterface(body, auth) {
      assert.deepEqual(body, input)
      assert.equal(auth, actor)
      return networkInterface
    },
    async updateInterface(id, body, auth) {
      assert.equal(id, interfaceId)
      assert.deepEqual(body, { name: 'Ethernet2' })
      assert.equal(auth, actor)
      return { ...networkInterface, name: 'Ethernet2' }
    },
  })

  const createResponse = {
    status(value) { assert.equal(value, 201); return this },
    json(value) { assert.deepEqual(value, { interface: networkInterface }) },
  }
  let forwardedError
  await controller.createInterface({
    validated: { body: input },
    auth: actor,
    requestId: 'client-controlled-request-id',
  }, createResponse, (error) => { forwardedError = error })
  assert.equal(forwardedError, undefined)

  const updateResponse = {
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { interface: { ...networkInterface, name: 'Ethernet2' } }) },
  }
  await controller.updateInterface({
    validated: { params: { interfaceId }, body: { name: 'Ethernet2' } },
    auth: actor,
  }, updateResponse, (error) => { forwardedError = error })
  assert.equal(forwardedError, undefined)
})
