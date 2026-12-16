import assert from 'node:assert/strict'
import test from 'node:test'
import deviceTypeRoutes from '../../src/routes/deviceTypeRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'

function getRoute(path) {
  const layer = deviceTypeRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods.get,
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('mounts only authenticated read routes with deviceTypes.read authorization', () => {
  assert.equal(deviceTypeRoutes.stack.length, 6)
  for (const [path, expectedLength] of [['/', 4], ['/:deviceTypeId', 4]]) {
    const handlers = getRoute(path)
    assert.equal(handlers.length, expectedLength)
    assert.equal(handlers[0].name, 'requireSession')
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, 'deviceTypes', 'read'), true)
    }
    assert.equal(isAuthorized('invalid-role', 'deviceTypes', 'read'), false)
    assert.equal(isAuthorized('admin', 'deviceTypes', 'create'), true)
    assert.equal(isAuthorized('network-engineer', 'deviceTypes', 'create'), false)
    assert.equal(isAuthorized('viewer', 'deviceTypes', 'create'), false)
  }
})

test('rejects unauthenticated requests before authorization or controller execution', async () => {
  let error
  await getRoute('/')[0]({ headers: {} }, {}, (received) => { error = received })
  assert.equal(error?.code, 'AUTHENTICATION_REQUIRED')
})

test('validates detail UUIDs and rejects unsupported collection query parameters', () => {
  const listValidator = getRoute('/')[2]
  const detailValidator = getRoute('/:deviceTypeId')[2]
  const listRequest = { query: {} }
  let error
  listValidator(listRequest, {}, (received) => { error = received })
  assert.equal(error, undefined)
  assert.deepEqual(listRequest.validated.query, { limit: 50, offset: 0, search: null })

  let invalidQueryError
  listValidator({ query: { includeInactive: 'true' } }, {}, (received) => {
    invalidQueryError = received
  })
  assert.equal(invalidQueryError?.code, 'VALIDATION_ERROR')

  let validIdError
  detailValidator({
    params: { deviceTypeId: '00000000-0000-4000-8000-000000000001' },
  }, {}, (received) => { validIdError = received })
  assert.equal(validIdError, undefined)

  let invalidIdError
  detailValidator({ params: { deviceTypeId: 'invalid' } }, {}, (received) => {
    invalidIdError = received
  })
  assert.equal(invalidIdError?.code, 'VALIDATION_ERROR')
})
