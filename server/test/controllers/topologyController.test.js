import assert from 'node:assert/strict'
import test from 'node:test'
import { createTopologyController } from '../../src/controllers/topologyController.js'

test('returns topology envelope and forwards failures', async () => {
  const topology = {
    sites: [],
    devices: [],
    interfaces: [],
    physicalEdges: [],
    counts: { sites: 0, devices: 0, interfaces: 0, physicalEdges: 0 },
  }
  const controller = createTopologyController({
    async getTopology(query) {
      assert.deepEqual(query, {})
      return { topology }
    },
  })

  let statusCode
  let responseBody
  const response = {
    status(value) { statusCode = value; return this },
    json(value) { responseBody = value },
  }
  let forwardedError

  await controller.getTopology({ validated: { query: {} } }, response, (error) => {
    forwardedError = error
  })

  assert.equal(forwardedError, undefined)
  assert.equal(statusCode, 200)
  assert.deepEqual(responseBody, { topology })

  const failure = new Error('test failure')
  const failedController = createTopologyController({
    async getTopology() { throw failure },
  })
  const failedResponse = {
    status() { assert.fail('Failed requests must not send a success response') },
    json() { assert.fail('Failed requests must not send a response body') },
  }

  await failedController.getTopology({ validated: { query: {} } }, failedResponse, (error) => {
    forwardedError = error
  })
  assert.equal(forwardedError, failure)
})
