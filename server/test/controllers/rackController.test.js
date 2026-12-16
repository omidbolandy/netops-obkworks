import assert from 'node:assert/strict'
import test from 'node:test'
import { createRackController } from '../../src/controllers/rackController.js'

const rackId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'

test('returns Rack collection envelope', async () => {
  const racks = [{ id: rackId }]
  const controller = createRackController({
    async listRacks() { return racks },
  })
  let statusCode
  let responseBody
  const response = {
    setHeader() {},
    status(value) { statusCode = value; return this },
    json(value) { responseBody = value },
  }
  let forwardedError

  await controller.listRacks({}, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  assert.equal(statusCode, 200)
  assert.deepEqual(responseBody, { racks })
})

test('returns Rack detail and forwards failures without success response', async () => {
  const rack = { id: rackId }
  const controller = createRackController({
    async getRack(id) {
      assert.equal(id, rackId)
      return rack
    },
  })
  const response = {
    setHeader() {},
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { rack }) },
  }
  let forwardedError

  await controller.getRack({
    validated: { params: { rackId } },
  }, response, (error) => { forwardedError = error })
  assert.equal(forwardedError, undefined)

  const failure = new Error('test failure')
  const failedController = createRackController({
    async getRack() { throw failure },
  })
  const failedResponse = {
    setHeader() {},
    status() { assert.fail('Failed requests must not send a success response') },
    json() { assert.fail('Failed requests must not send a response body') },
  }
  await failedController.getRack({
    validated: { params: { rackId } },
  }, failedResponse, (error) => { forwardedError = error })
  assert.equal(forwardedError, failure)
})

test('returns Rack Create and Update envelopes with their established status codes', async () => {
  const rack = { id: rackId }
  const input = { name: 'Updated Rack' }
  const auth = { userId: rackId }
  const controller = createRackController({
    async createRack(receivedInput, receivedAuth, receivedRequestId) {
      assert.deepEqual(receivedInput, input)
      assert.equal(receivedAuth, auth)
      assert.equal(receivedRequestId, requestId)
      return rack
    },
    async updateRack(receivedId, receivedInput, receivedAuth, receivedRequestId) {
      assert.equal(receivedId, rackId)
      assert.deepEqual(receivedInput, input)
      assert.equal(receivedAuth, auth)
      assert.equal(receivedRequestId, requestId)
      return rack
    },
  })

  const createResponse = {
    status(value) { assert.equal(value, 201); return this },
    json(value) { assert.deepEqual(value, { rack }) },
  }
  const updateResponse = {
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { rack }) },
  }
  await controller.createRack({
    validated: { body: input },
    auth,
    requestId,
    headers: { 'x-request-id': 'untrusted-header-value' },
  }, createResponse, (error) => { throw error })
  await controller.updateRack({
    validated: { params: { rackId }, body: input },
    auth,
    requestId,
  }, updateResponse, (error) => { throw error })
})
