import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeviceTypeController } from '../../src/controllers/deviceTypeController.js'
import { errorMiddleware } from '../../src/middlewares/errorMiddleware.js'
import { setApiNoStore } from '../../src/middlewares/apiCachePolicy.js'
import { AppError } from '../../src/utils/AppError.js'

const deviceTypeId = '00000000-0000-4000-8000-000000000001'

function createResponse() {
  const headers = {}
  return {
    headers,
    statusCode: undefined,
    body: undefined,
    headersSent: false,
    setHeader(name, value) { headers[name] = value },
    status(statusCode) { this.statusCode = statusCode; return this },
    json(body) { this.body = body; return this },
  }
}

test('returns Device Types collection envelope with no-store header', async () => {
  const deviceTypes = [{ id: deviceTypeId, code: 'switch', displayName: 'Switch' }]
  const controller = createDeviceTypeController({
    async listDeviceTypes() { return deviceTypes },
  })
  const response = createResponse()
  let forwardedError

  setApiNoStore({}, response, () => {})
  await controller.listDeviceTypes({}, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body, { deviceTypes })
  assert.equal(response.headers['Cache-Control'], 'no-store')
  assert.equal(response.headers.Pragma, 'no-cache')
})

test('returns Device Type detail envelope and maps not-found without exposing internals', async () => {
  const deviceType = { id: deviceTypeId, code: 'switch', displayName: 'Switch' }
  const detailController = createDeviceTypeController({
    async getDeviceType(id) {
      assert.equal(id, deviceTypeId)
      return deviceType
    },
  })
  const detailResponse = createResponse()
  let forwardedError

  setApiNoStore({}, detailResponse, () => {})
  await detailController.getDeviceType({
    validated: { params: { deviceTypeId } },
  }, detailResponse, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  assert.equal(detailResponse.statusCode, 200)
  assert.deepEqual(detailResponse.body, { deviceType })
  assert.equal(detailResponse.headers['Cache-Control'], 'no-store')
  assert.equal(detailResponse.headers.Pragma, 'no-cache')

  const notFound = new AppError('Device Type was not found', {
    statusCode: 404,
    code: 'DEVICE_TYPE_NOT_FOUND',
  })
  const notFoundController = createDeviceTypeController({
    async getDeviceType() { throw notFound },
  })
  const notFoundResponse = createResponse()
  setApiNoStore({}, notFoundResponse, () => {})
  await notFoundController.getDeviceType({
    validated: { params: { deviceTypeId } },
  }, notFoundResponse, (error) => { forwardedError = error })

  assert.equal(forwardedError, notFound)
  errorMiddleware(notFound, { method: 'GET', path: `/api/v1/device-types/${deviceTypeId}` },
    notFoundResponse, assert.fail)
  assert.equal(notFoundResponse.statusCode, 404)
  assert.equal(notFoundResponse.body.error.code, 'DEVICE_TYPE_NOT_FOUND')
  assert.equal(notFoundResponse.headers['Cache-Control'], 'no-store')
  assert.equal(notFoundResponse.headers.Pragma, 'no-cache')
})

test('forwards unexpected errors to sanitized error handling', async () => {
  const secret = 'database credential must not escape'
  const controller = createDeviceTypeController({
    async listDeviceTypes() { throw new Error(secret) },
  })
  const response = createResponse()
  let forwardedError

  setApiNoStore({}, response, () => {})
  await controller.listDeviceTypes({}, response, (error) => { forwardedError = error })

  assert.equal(forwardedError?.message, secret)
  assert.equal(response.headers['Cache-Control'], 'no-store')
  errorMiddleware(forwardedError, { method: 'GET', path: '/api/v1/device-types' },
    response, assert.fail)
  assert.equal(response.statusCode, 500)
  assert.doesNotMatch(JSON.stringify(response.body), /database credential/)
  assert.equal(response.headers['Cache-Control'], 'no-store')
})

test('returns safe Create, Update, and Deactivate envelopes with the trusted Actor context', async () => {
  const requestId = '00000000-0000-4000-8000-000000000010'
  const actor = Object.freeze({
    userId: '00000000-0000-4000-8000-000000000002',
    role: 'admin',
  })
  const deviceType = {
    id: deviceTypeId,
    code: 'router',
    displayName: 'Router',
    isActive: false,
  }
  const calls = []
  const controller = createDeviceTypeController({
    async createDeviceType(...args) { calls.push(['create', ...args]); return deviceType },
    async updateDeviceType(...args) { calls.push(['update', ...args]); return deviceType },
    async deactivateDeviceType(...args) { calls.push(['deactivate', ...args]); return deviceType },
  })

  const createResponse = createResponseForTest()
  setApiNoStore({}, createResponse, () => {})
  await controller.createDeviceType({
    validated: { body: { code: 'router', displayName: 'Router' } },
    auth: actor,
    requestId,
  }, createResponse, assert.fail)
  assert.equal(createResponse.statusCode, 201)
  assert.deepEqual(createResponse.body, { deviceType })

  const updateResponse = createResponseForTest()
  setApiNoStore({}, updateResponse, () => {})
  await controller.updateDeviceType({
    validated: {
      params: { deviceTypeId },
      body: { displayName: 'Router' },
    },
    auth: actor,
    requestId,
  }, updateResponse, assert.fail)
  assert.equal(updateResponse.statusCode, 200)
  assert.deepEqual(updateResponse.body, { deviceType })

  const deactivateResponse = createResponseForTest()
  setApiNoStore({}, deactivateResponse, () => {})
  await controller.deactivateDeviceType({
    validated: { params: { deviceTypeId } },
    auth: actor,
    requestId,
  }, deactivateResponse, assert.fail)
  assert.equal(deactivateResponse.statusCode, 200)
  assert.deepEqual(deactivateResponse.body, { deviceType })
  assert.deepEqual(calls, [
    ['create', { code: 'router', displayName: 'Router' }, actor, requestId],
    ['update', deviceTypeId, { displayName: 'Router' }, actor, requestId],
    ['deactivate', deviceTypeId, actor, requestId],
  ])
  for (const response of [createResponse, updateResponse, deactivateResponse]) {
    assert.equal(response.headers['Cache-Control'], 'no-store')
    assert.equal(response.headers.Pragma, 'no-cache')
  }
})

function createResponseForTest() {
  const headers = {}
  return {
    headers,
    statusCode: undefined,
    body: undefined,
    headersSent: false,
    setHeader(name, value) { headers[name] = value },
    status(statusCode) { this.statusCode = statusCode; return this },
    json(body) { this.body = body; return this },
  }
}
