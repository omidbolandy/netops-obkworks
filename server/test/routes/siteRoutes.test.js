import assert from 'node:assert/strict'
import test from 'node:test'
import siteRoutes from '../../src/routes/siteRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'

const siteId = '00000000-0000-4000-8000-000000000001'

function getRoute(path) {
  const layer = siteRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods.get,
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('preserves authenticated Sites read routes and their sites.read authorization', () => {
  assert.equal(siteRoutes.stack.length, 6)
  for (const path of ['/', '/:siteId']) {
    const handlers = getRoute(path)
    assert.equal(handlers.length, 4)
    assert.equal(handlers[0].name, 'requireSession')
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, 'sites', 'read'), true)
    }
    assert.equal(isAuthorized('invalid-role', 'sites', 'read'), false)
    assert.equal(isAuthorized('admin', 'sites', 'create'), true)
    assert.equal(isAuthorized('network-engineer', 'sites', 'create'), true)
    assert.equal(isAuthorized('viewer', 'sites', 'create'), false)
  }
})

test('rejects unauthenticated requests before authorization or controller execution', async () => {
  let error
  await getRoute('/')[0]({ headers: {} }, {}, (received) => { error = received })
  assert.equal(error?.code, 'AUTHENTICATION_REQUIRED')
})

test('validates detail UUIDs and rejects unsupported collection query parameters', () => {
  const listValidator = getRoute('/')[2]
  const detailValidator = getRoute('/:siteId')[2]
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
  detailValidator({ params: { siteId } }, {}, (received) => { validIdError = received })
  assert.equal(validIdError, undefined)

  let invalidIdError
  detailValidator({ params: { siteId: 'invalid' } }, {}, (received) => {
    invalidIdError = received
  })
  assert.equal(invalidIdError?.code, 'VALIDATION_ERROR')
})
