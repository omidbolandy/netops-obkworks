import assert from 'node:assert/strict'
import test from 'node:test'
import rackPlacementRoutes from '../../src/routes/rackPlacementRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'

const rackPlacementId = '00000000-0000-4000-8000-000000000001'

function getRoute(path, method = 'get') {
  const layer = rackPlacementRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods[method],
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('mounts authenticated read routes with existing rackPlacements.read policy', () => {
  assert.equal(rackPlacementRoutes.stack.length, 5)
  for (const path of ['/', '/:rackPlacementId']) {
    const handlers = getRoute(path)
    assert.equal(handlers.length, 4)
    assert.equal(handlers[0].name, 'requireSession')
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, 'rackPlacements', 'read'), true)
    }
    assert.equal(isAuthorized('invalid-role', 'rackPlacements', 'read'), false)
    assert.equal(isAuthorized('viewer', 'rackPlacements', 'create'), false)
  }
})

test('Placement writes use existing Create and Update permissions with CSRF and JSON guards', () => {
  for (const [path, method, action] of [
    ['/', 'post', 'create'],
    ['/:rackPlacementId/end', 'post', 'update'],
  ]) {
    const handlers = getRoute(path, method)
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(handlers[1].name, 'requireCsrf')
    assert.equal(isAuthorized('admin', 'rackPlacements', action), true)
    assert.equal(isAuthorized('network-engineer', 'rackPlacements', action), true)
    assert.equal(isAuthorized('viewer', 'rackPlacements', action), false)
  }
})

test('Placement write validators reject invalid ranges and client-supplied lifecycle fields', () => {
  const createValidator = getRoute('/', 'post')[4]
  const endValidator = getRoute('/:rackPlacementId/end', 'post')[4]
  const body = {
    rackId: rackPlacementId,
    deviceId: rackPlacementId,
    startUnit: 1,
    endUnit: 2,
  }
  let error
  createValidator({ body }, {}, (received) => { error = received })
  assert.equal(error, undefined)

  let invalidRangeError
  createValidator({
    body: { ...body, startUnit: 2, endUnit: 1 },
  }, {}, (received) => { invalidRangeError = received })
  assert.equal(invalidRangeError?.code, 'VALIDATION_ERROR')

  let suppliedTimestampError
  createValidator({
    body: { ...body, occupiedFrom: '2026-01-01T00:00:00Z' },
  }, {}, (received) => { suppliedTimestampError = received })
  assert.equal(suppliedTimestampError?.code, 'VALIDATION_ERROR')

  let nonEmptyEndError
  endValidator({
    params: { rackPlacementId },
    body: { occupiedTo: '2026-01-01T00:00:00Z' },
  }, {}, (received) => { nonEmptyEndError = received })
  assert.equal(nonEmptyEndError?.code, 'VALIDATION_ERROR')
})

test('rejects unauthenticated and client-forged identity requests', async () => {
  let unauthenticatedError
  await getRoute('/')[0]({ headers: {} }, {}, (error) => {
    unauthenticatedError = error
  })
  assert.equal(unauthenticatedError?.code, 'AUTHENTICATION_REQUIRED')

  let forgedContextError
  await getRoute('/')[1]({
    auth: { userId: rackPlacementId, role: 'admin' },
  }, {}, (error) => { forgedContextError = error })
  assert.equal(forgedContextError?.code, 'AUTHENTICATION_REQUIRED')
})

test('validates Rack Placement UUID and rejects unsupported collection query parameters', () => {
  const listValidator = getRoute('/')[2]
  const detailValidator = getRoute('/:rackPlacementId')[2]
  const listRequest = { query: {} }
  let error
  listValidator(listRequest, {}, (received) => { error = received })
  assert.equal(error, undefined)
  assert.deepEqual(listRequest.validated.query, { limit: 50, offset: 0, search: null })

  let invalidQueryError
  listValidator({ query: { rackId: '00000000-0000-4000-8000-000000000002' } }, {}, (received) => {
    invalidQueryError = received
  })
  assert.equal(invalidQueryError?.code, 'VALIDATION_ERROR')

  let validIdError
  detailValidator({
    params: { rackPlacementId },
  }, {}, (received) => { validIdError = received })
  assert.equal(validIdError, undefined)

  let invalidIdError
  detailValidator({ params: { rackPlacementId: 'invalid' } }, {}, (received) => {
    invalidIdError = received
  })
  assert.equal(invalidIdError?.code, 'VALIDATION_ERROR')
})
