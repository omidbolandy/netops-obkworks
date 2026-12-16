import assert from 'node:assert/strict'
import test from 'node:test'
import ipAddressRoutes from '../../src/routes/ipAddressRoutes.js'
import { ipAddressController } from '../../src/controllers/ipAddressController.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'

const ipAddressId = '00000000-0000-4000-8000-000000000001'

function getRoute(path) {
  const layer = ipAddressRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods.get,
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('mounts authenticated read routes with existing ipAddresses.read policy', () => {
  assert.equal(ipAddressRoutes.stack.length, 5)
  for (const path of ['/', '/:ipAddressId']) {
    const handlers = getRoute(path)
    assert.equal(handlers.length, 4)
    assert.equal(handlers[0].name, 'requireSession')
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, 'ipAddresses', 'read'), true)
    }
    assert.equal(isAuthorized('invalid-role', 'ipAddresses', 'read'), false)
    assert.equal(isAuthorized('viewer', 'ipAddresses', 'create'), false)
  }
})

test('mounts write routes with Session, CSRF, role, and validation gates', () => {
  for (const [path, method, permission] of [
    ['/', 'post', 'create'],
    ['/:ipAddressId', 'patch', 'update'],
  ]) {
    const layer = ipAddressRoutes.stack.find(
      (entry) => entry.route?.path === path && entry.route.methods[method],
    )
    assert.ok(layer)
    const handlers = layer.route.stack.map((entry) => entry.handle)
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(handlers[1].name, 'requireCsrf')
    assert.equal(handlers[2].name, 'authorize')
    assert.equal(handlers[3].name, 'requireJson')
    for (const role of ['admin', 'network-engineer']) {
      assert.equal(isAuthorized(role, 'ipAddresses', permission), true)
    }
    assert.equal(isAuthorized('viewer', 'ipAddresses', permission), false)
  }
})

test('dispatches each IP Address write endpoint to its matching controller operation', () => {
  for (const [path, method, controller] of [
    ['/', 'post', ipAddressController.createIpAddress],
    ['/:ipAddressId', 'patch', ipAddressController.updateIpAddress],
  ]) {
    const layer = ipAddressRoutes.stack.find(
      (entry) => entry.route?.path === path && entry.route.methods[method],
    )
    assert.ok(layer)
    assert.equal(layer.route.stack.at(-1).handle, controller)
  }
})

test('rejects unauthenticated and client-forged identity requests', async () => {
  let unauthenticatedError
  await getRoute('/')[0]({ headers: {} }, {}, (error) => {
    unauthenticatedError = error
  })
  assert.equal(unauthenticatedError?.code, 'AUTHENTICATION_REQUIRED')

  let forgedContextError
  await getRoute('/')[1]({
    auth: { userId: ipAddressId, role: 'admin' },
  }, {}, (error) => { forgedContextError = error })
  assert.equal(forgedContextError?.code, 'AUTHENTICATION_REQUIRED')
})

test('validates IP Address UUID and rejects unsupported collection query parameters', () => {
  const listValidator = getRoute('/')[2]
  const detailValidator = getRoute('/:ipAddressId')[2]
  const listRequest = { query: {} }
  let error
  listValidator(listRequest, {}, (received) => { error = received })
  assert.equal(error, undefined)
  assert.deepEqual(listRequest.validated.query, { limit: 50, offset: 0, search: null })

  let validSiteError
  listValidator({ query: { siteId: '00000000-0000-4000-8000-000000000002' } }, {}, (received) => {
    validSiteError = received
  })
  assert.equal(validSiteError, undefined)

  let invalidSiteError
  listValidator({ query: { siteId: 'invalid' } }, {}, (received) => {
    invalidSiteError = received
  })
  assert.equal(invalidSiteError?.code, 'VALIDATION_ERROR')

  let unsupportedQueryError
  listValidator({ query: { unsupported: 'value' } }, {}, (received) => {
    unsupportedQueryError = received
  })
  assert.equal(unsupportedQueryError?.code, 'VALIDATION_ERROR')

  let validIdError
  detailValidator({ params: { ipAddressId } }, {}, (received) => { validIdError = received })
  assert.equal(validIdError, undefined)

  let invalidIdError
  detailValidator({ params: { ipAddressId: 'invalid' } }, {}, (received) => {
    invalidIdError = received
  })
  assert.equal(invalidIdError?.code, 'VALIDATION_ERROR')

  const createLayer = ipAddressRoutes.stack.find(
    (entry) => entry.route?.path === '/' && entry.route.methods.post,
  )
  const createValidator = createLayer.route.stack.find((entry) => entry.handle.name === 'requestValidationMiddleware').handle
  const createRequest = { body: { prefixId: '00000000-0000-4000-8000-000000000003', address: '192.0.2.10' } }
  let createError
  createValidator(createRequest, {}, (received) => { createError = received })
  assert.equal(createError, undefined)
  assert.deepEqual(createRequest.validated.body, {
    prefixId: '00000000-0000-4000-8000-000000000003',
    address: '192.0.2.10',
    description: undefined,
  })
})
