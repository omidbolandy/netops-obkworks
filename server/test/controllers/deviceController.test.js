import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeviceController } from '../../src/controllers/deviceController.js'

const deviceId = '00000000-0000-4000-8000-000000000001'

test('returns Devices collection envelope', async () => {
  const devices = [{ id: deviceId }]
  const controller = createDeviceController({
    async listDevices() { return devices },
  })
  let statusCode
  let responseBody
  const response = {
    setHeader() {},
    status(value) { statusCode = value; return this },
    json(value) { responseBody = value },
  }
  let forwardedError

  await controller.listDevices({}, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  assert.equal(statusCode, 200)
  assert.deepEqual(responseBody, { devices })
})

test('returns Device detail and forwards failures without success response', async () => {
  const device = { id: deviceId }
  const controller = createDeviceController({
    async getDevice(id) {
      assert.equal(id, deviceId)
      return device
    },
  })
  const response = {
    setHeader() {},
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { device }) },
  }
  let forwardedError

  await controller.getDevice({
    validated: { params: { deviceId } },
  }, response, (error) => { forwardedError = error })
  assert.equal(forwardedError, undefined)

  const failure = new Error('test failure')
  const failedController = createDeviceController({
    async getDevice() { throw failure },
  })
  const failedResponse = {
    setHeader() {},
    status() { assert.fail('Failed requests must not send a success response') },
    json() { assert.fail('Failed requests must not send a response body') },
  }
  await failedController.getDevice({
    validated: { params: { deviceId } },
  }, failedResponse, (error) => { forwardedError = error })
  assert.equal(forwardedError, failure)
})

test('returns the established Device envelope for Create, Update, and status changes', async () => {
  const device = { id: deviceId, status: 'active' }
  const calls = []
  const controller = createDeviceController({
    async createDevice(body, actor) {
      calls.push(['create', body, actor])
      return device
    },
    async updateDevice(id, body, actor) {
      calls.push(['update', id, body, actor])
      return device
    },
    async changeDeviceStatus(id, body, actor) {
      calls.push(['status', id, body, actor])
      return device
    },
  })
  const actor = Object.freeze({ userId: deviceId, role: 'admin' })
  const request = {
    auth: actor,
    validated: { params: { deviceId }, body: { name: 'Router' } },
  }

  for (const [handler, expectedStatus] of [
    [controller.createDevice, 201],
    [controller.updateDevice, 200],
    [controller.changeDeviceStatus, 200],
  ]) {
    let statusCode
    let body
    const response = {
      status(value) { statusCode = value; return this },
      json(value) { body = value },
    }
    let forwardedError
    await handler(request, response, (error) => { forwardedError = error })
    assert.equal(forwardedError, undefined)
    assert.equal(statusCode, expectedStatus)
    assert.deepEqual(body, { device })
  }

  assert.deepEqual(calls, [
    ['create', { name: 'Router' }, actor],
    ['update', deviceId, { name: 'Router' }, actor],
    ['status', deviceId, { name: 'Router' }, actor],
  ])
})
