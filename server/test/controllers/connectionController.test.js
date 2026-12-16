import assert from 'node:assert/strict'
import test from 'node:test'
import { createConnectionController } from '../../src/controllers/connectionController.js'

const connectionId = '00000000-0000-4000-8000-000000000001'

test('returns Connections collection envelope', async () => {
  const connections = [{ id: connectionId }]
  const controller = createConnectionController({
    async listConnections() { return connections },
  })
  let statusCode
  let responseBody
  const response = {
    setHeader() {},
    status(value) { statusCode = value; return this },
    json(value) { responseBody = value },
  }
  let forwardedError

  await controller.listConnections({}, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  assert.equal(statusCode, 200)
  assert.deepEqual(responseBody, { connections })
})

test('returns Connection detail and forwards failures without success response', async () => {
  const connection = { id: connectionId }
  const controller = createConnectionController({
    async getConnection(id) {
      assert.equal(id, connectionId)
      return connection
    },
  })
  const response = {
    setHeader() {},
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { connection }) },
  }
  let forwardedError

  await controller.getConnection({
    validated: { params: { connectionId } },
  }, response, (error) => { forwardedError = error })
  assert.equal(forwardedError, undefined)

  const failure = new Error('test failure')
  const failedController = createConnectionController({
    async getConnection() { throw failure },
  })
  const failedResponse = {
    setHeader() {},
    status() { assert.fail('Failed requests must not send a success response') },
    json() { assert.fail('Failed requests must not send a response body') },
  }
  await failedController.getConnection({
    validated: { params: { connectionId } },
  }, failedResponse, (error) => { forwardedError = error })
  assert.equal(forwardedError, failure)
})

test('returns Create, Update, and End Connection envelopes', async () => {
  const connection = { id: connectionId }
  const body = { description: 'Fiber uplink' }
  const auth = { userId: connectionId }
  const controller = createConnectionController({
    async createConnection(receivedBody, receivedAuth) {
      assert.deepEqual(receivedBody, body)
      assert.equal(receivedAuth, auth)
      return connection
    },
    async updateConnection(receivedId, receivedBody, receivedAuth) {
      assert.equal(receivedId, connectionId)
      assert.deepEqual(receivedBody, body)
      assert.equal(receivedAuth, auth)
      return connection
    },
    async endConnection(receivedId, receivedAuth) {
      assert.equal(receivedId, connectionId)
      assert.equal(receivedAuth, auth)
      return connection
    },
  })

  const response = (expectedStatus) => ({
    status(statusCode) { assert.equal(statusCode, expectedStatus); return this },
    json(payload) { assert.deepEqual(payload, { connection }) },
  })
  await controller.createConnection({
    validated: { body },
    auth,
  }, response(201), (error) => { throw error })
  await controller.updateConnection({
    validated: { params: { connectionId }, body },
    auth,
  }, response(200), (error) => { throw error })
  await controller.endConnection({
    validated: { params: { connectionId }, body: {} },
    auth,
  }, response(200), (error) => { throw error })
})
