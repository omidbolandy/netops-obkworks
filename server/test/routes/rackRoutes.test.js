import assert from 'node:assert/strict'
import test from 'node:test'
import rackRoutes from '../../src/routes/rackRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'

const rackId = '00000000-0000-4000-8000-000000000001'

function getRoute(path, method = 'get') {
  const layer = rackRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods[method],
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('mounts only authenticated read routes with existing racks.read policy', () => {
  assert.equal(rackRoutes.stack.length, 5)
  for (const path of ['/', '/:rackId']) {
    const handlers = getRoute(path)
    assert.equal(handlers.length, 4)
    assert.equal(handlers[0].name, 'requireSession')
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, 'racks', 'read'), true)
    }
    assert.equal(isAuthorized('invalid-role', 'racks', 'read'), false)
    assert.equal(isAuthorized('viewer', 'racks', 'create'), false)
  }
})

test('Rack writes use the existing Create and Update permissions with CSRF and JSON guards', () => {
  for (const [path, method, action] of [
    ['/', 'post', 'create'],
    ['/:rackId', 'patch', 'update'],
  ]) {
    const handlers = getRoute(path, method)
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(handlers[1].name, 'requireCsrf')
    assert.equal(isAuthorized('admin', 'racks', action), true)
    assert.equal(isAuthorized('network-engineer', 'racks', action), true)
    assert.equal(isAuthorized('viewer', 'racks', action), false)
  }
})

test('Rack write validators reject immutable fields and malformed values', () => {
  const createValidator = getRoute('/', 'post')[4]
  const updateValidator = getRoute('/:rackId', 'patch')[4]
  const validCreate = {
    siteId: rackId,
    code: 'RACK-01',
    name: 'Core Rack',
    capacityUnits: 42,
  }
  let error
  createValidator({ body: validCreate }, {}, (received) => { error = received })
  assert.equal(error, undefined)

  let unsupportedFieldError
  updateValidator({
    params: { rackId },
    body: { siteId: rackId, name: 'Changed' },
  }, {}, (received) => { unsupportedFieldError = received })
  assert.equal(unsupportedFieldError?.code, 'VALIDATION_ERROR')

  let invalidCapacityError
  createValidator({
    body: { ...validCreate, capacityUnits: 0 },
  }, {}, (received) => { invalidCapacityError = received })
  assert.equal(invalidCapacityError?.code, 'VALIDATION_ERROR')
})

test('rejects unauthenticated and client-forged identity requests', async () => {
  let unauthenticatedError
  await getRoute('/')[0]({ headers: {} }, {}, (error) => {
    unauthenticatedError = error
  })
  assert.equal(unauthenticatedError?.code, 'AUTHENTICATION_REQUIRED')

  let forgedContextError
  await getRoute('/')[1]({
    auth: { userId: rackId, role: 'admin' },
  }, {}, (error) => { forgedContextError = error })
  assert.equal(forgedContextError?.code, 'AUTHENTICATION_REQUIRED')
})

test('validates Rack UUID and rejects unsupported collection query parameters', () => {
  const listValidator = getRoute('/')[2]
  const detailValidator = getRoute('/:rackId')[2]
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
  detailValidator({ params: { rackId } }, {}, (received) => { validIdError = received })
  assert.equal(validIdError, undefined)

  let invalidIdError
  detailValidator({ params: { rackId: 'invalid' } }, {}, (received) => {
    invalidIdError = received
  })
  assert.equal(invalidIdError?.code, 'VALIDATION_ERROR')
})
