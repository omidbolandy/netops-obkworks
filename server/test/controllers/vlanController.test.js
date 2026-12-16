import assert from 'node:assert/strict'
import test from 'node:test'
import { createVlanController } from '../../src/controllers/vlanController.js'

const vlanId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000010'

test('returns VLAN collection envelope', async () => {
  const vlans = [{ id: vlanId }]
  const controller = createVlanController({
    async listVlans() { return vlans },
  })
  let statusCode
  let responseBody
  const response = {
    setHeader() {},
    status(value) { statusCode = value; return this },
    json(value) { responseBody = value },
  }
  let forwardedError

  await controller.listVlans({}, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  assert.equal(statusCode, 200)
  assert.deepEqual(responseBody, { vlans })
})

test('returns VLAN detail and forwards service errors', async () => {
  const vlan = { id: vlanId }
  const controller = createVlanController({
    async getVlan(id) {
      assert.equal(id, vlanId)
      return vlan
    },
  })
  const response = {
    setHeader() {},
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { vlan }) },
  }
  let forwardedError

  await controller.getVlan({
    validated: { params: { vlanId } },
  }, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  const failure = new Error('test failure')
  const failedController = createVlanController({
    async getVlan() { throw failure },
  })
  await failedController.getVlan({
    validated: { params: { vlanId } },
  }, {
    setHeader() {},
    status() { assert.fail('Failed requests must not send a success response') },
    json() { assert.fail('Failed requests must not send a response body') },
  }, (error) => { forwardedError = error })
  assert.equal(forwardedError, failure)
})

test('returns Create and Update VLAN envelopes using validated data and trusted auth', async () => {
  const actor = {
    userId: '00000000-0000-4000-8000-000000000002',
    role: 'admin',
  }
  const createInput = {
    siteId: '00000000-0000-4000-8000-000000000003',
    vlanNumber: 120,
    name: 'Production',
  }
  const vlan = { id: vlanId, name: 'Production' }
  const controller = createVlanController({
    async createVlan(...args) {
      assert.equal(args.length, 3)
      const [input, auth, receivedRequestId] = args
      assert.deepEqual(input, createInput)
      assert.equal(auth, actor)
      assert.equal(receivedRequestId, requestId)
      return vlan
    },
    async updateVlan(...args) {
      assert.equal(args.length, 4)
      const [id, input, auth, receivedRequestId] = args
      assert.equal(id, vlanId)
      assert.deepEqual(input, { name: 'Production 2' })
      assert.equal(auth, actor)
      assert.equal(receivedRequestId, requestId)
      return { ...vlan, name: 'Production 2' }
    },
  })
  let forwardedError
  await controller.createVlan({
    validated: { body: createInput },
    auth: actor,
    requestId,
  }, {
    status(value) { assert.equal(value, 201); return this },
    json(value) { assert.deepEqual(value, { vlan }) },
  }, (error) => { forwardedError = error })
  assert.equal(forwardedError, undefined)

  await controller.updateVlan({
    validated: { params: { vlanId }, body: { name: 'Production 2' } },
    auth: actor,
    requestId,
  }, {
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { vlan: { ...vlan, name: 'Production 2' } }) },
  }, (error) => { forwardedError = error })
  assert.equal(forwardedError, undefined)
})
