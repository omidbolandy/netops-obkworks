import assert from 'node:assert/strict'
import test from 'node:test'
import deviceRoutes from '../../src/routes/deviceRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'

const deviceId = '00000000-0000-4000-8000-000000000001'

function getRoute(path, method = 'get') {
  const layer = deviceRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods[method],
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('preserves authenticated Read routes and adds Admin/Network Engineer write permissions', () => {
  assert.equal(deviceRoutes.stack.length, 6)
  for (const path of ['/', '/:deviceId']) {
    const handlers = getRoute(path)
    assert.equal(handlers.length, 4)
    assert.equal(handlers[0].name, 'requireSession')
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, 'devices', 'read'), true)
    }
    assert.equal(isAuthorized('invalid-role', 'devices', 'read'), false)
    assert.equal(isAuthorized('admin', 'devices', 'create'), true)
    assert.equal(isAuthorized('network-engineer', 'devices', 'create'), true)
    assert.equal(isAuthorized('viewer', 'devices', 'create'), false)
  }
  for (const [path, method, action] of [
    ['/', 'post', 'create'],
    ['/:deviceId', 'patch', 'update'],
    ['/:deviceId/status', 'patch', 'setStatus'],
  ]) {
    const handlers = getRoute(path, method)
    assert.equal(handlers[0].name, 'requireSession')
    for (const role of ['admin', 'network-engineer']) {
      assert.equal(isAuthorized(role, 'devices', action), true)
    }
    assert.equal(isAuthorized('viewer', 'devices', action), false)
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
    auth: { userId: deviceId, role: 'admin' },
  }, {}, (error) => { forgedContextError = error })
  assert.equal(forgedContextError?.code, 'AUTHENTICATION_REQUIRED')
})

test('validates detail UUIDs and rejects unsupported collection query parameters', () => {
  const listValidator = getRoute('/')[2]
  const detailValidator = getRoute('/:deviceId')[2]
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
  detailValidator({ params: { deviceId } }, {}, (received) => { validIdError = received })
  assert.equal(validIdError, undefined)

  let invalidIdError
  detailValidator({ params: { deviceId: 'invalid' } }, {}, (received) => {
    invalidIdError = received
  })
  assert.equal(invalidIdError?.code, 'VALIDATION_ERROR')
})
