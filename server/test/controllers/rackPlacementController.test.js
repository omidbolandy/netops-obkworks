import assert from 'node:assert/strict'
import test from 'node:test'
import { createRackPlacementController } from '../../src/controllers/rackPlacementController.js'

const rackPlacementId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'

test('returns Rack Placements collection envelope', async () => {
  const rackPlacements = [{ id: rackPlacementId }]
  const controller = createRackPlacementController({
    async listRackPlacements() { return rackPlacements },
  })
  let statusCode
  let responseBody
  const response = {
    setHeader() {},
    status(value) { statusCode = value; return this },
    json(value) { responseBody = value },
  }
  let forwardedError

  await controller.listRackPlacements({}, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  assert.equal(statusCode, 200)
  assert.deepEqual(responseBody, { rackPlacements })
})

test('returns Rack Placement detail and forwards failures without success response', async () => {
  const rackPlacement = { id: rackPlacementId }
  const controller = createRackPlacementController({
    async getRackPlacement(id) {
      assert.equal(id, rackPlacementId)
      return rackPlacement
    },
  })
  const response = {
    setHeader() {},
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { rackPlacement }) },
  }
  let forwardedError

  await controller.getRackPlacement({
    validated: { params: { rackPlacementId } },
  }, response, (error) => { forwardedError = error })
  assert.equal(forwardedError, undefined)

  const failure = new Error('test failure')
  const failedController = createRackPlacementController({
    async getRackPlacement() { throw failure },
  })
  const failedResponse = {
    setHeader() {},
    status() { assert.fail('Failed requests must not send a success response') },
    json() { assert.fail('Failed requests must not send a response body') },
  }
  await failedController.getRackPlacement({
    validated: { params: { rackPlacementId } },
  }, failedResponse, (error) => { forwardedError = error })
  assert.equal(forwardedError, failure)
})

test('returns Placement Create and End envelopes with their established status codes', async () => {
  const rackPlacement = { id: rackPlacementId }
  const input = { rackId: rackPlacementId }
  const auth = { userId: rackPlacementId }
  const controller = createRackPlacementController({
    async createRackPlacement(receivedInput, receivedAuth, receivedRequestId) {
      assert.deepEqual(receivedInput, input)
      assert.equal(receivedAuth, auth)
      assert.equal(receivedRequestId, requestId)
      return rackPlacement
    },
    async endRackPlacement(receivedId, receivedAuth, receivedRequestId) {
      assert.equal(receivedId, rackPlacementId)
      assert.equal(receivedAuth, auth)
      assert.equal(receivedRequestId, requestId)
      return rackPlacement
    },
  })

  const createResponse = {
    status(value) { assert.equal(value, 201); return this },
    json(value) { assert.deepEqual(value, { rackPlacement }) },
  }
  const endResponse = {
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { rackPlacement }) },
  }
  await controller.createRackPlacement({
    validated: { body: input },
    auth,
    requestId,
  }, createResponse, (error) => { throw error })
  await controller.endRackPlacement({
    validated: { params: { rackPlacementId } },
    auth,
    requestId,
  }, endResponse, (error) => { throw error })
})
