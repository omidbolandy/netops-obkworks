import assert from 'node:assert/strict'
import test from 'node:test'
import topologyRoutes from '../../src/routes/topologyRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'

function getRoute(path = '/', method = 'get') {
  const layer = topologyRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods[method],
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('topology route uses Session, topology read authorization, validation, and controller order', () => {
  assert.equal(topologyRoutes.stack.length, 1)
  const handlers = getRoute()
  assert.equal(handlers.length, 4)
  assert.equal(handlers[0].name, 'requireSession')
  assert.equal(handlers[1].name, 'authorize')
  assert.equal(handlers[2].name, 'requestValidationMiddleware')
  assert.equal(handlers[3].name, 'getTopology')

  for (const role of ['admin', 'network-engineer', 'viewer']) {
    assert.equal(isAuthorized(role, 'topology', 'read'), true)
  }
  assert.equal(isAuthorized('invalid-role', 'topology', 'read'), false)
})

test('topology route rejects unauthenticated and forged identity requests', () => {
  const handlers = getRoute()

  let unauthenticatedError
  handlers[0]({ headers: {} }, {}, (error) => {
    unauthenticatedError = error
  })
  assert.equal(unauthenticatedError?.code, 'AUTHENTICATION_REQUIRED')

  let forgedError
  handlers[0]({
    auth: { userId: '00000000-0000-4000-8000-000000000001', role: 'admin' },
  }, {}, (error) => {
    forgedError = error
  })
  assert.equal(forgedError?.code, 'AUTHENTICATION_REQUIRED')
})

test('topology query accepts All Sites or one valid UUID and rejects invalid or extra query fields', () => {
  const validator = getRoute()[2]

  const allRequest = { query: {} }
  let error
  validator(allRequest, {}, (received) => { error = received })
  assert.equal(error, undefined)
  assert.deepEqual(allRequest.validated.query, {})

  const siteId = '00000000-0000-4000-8000-000000000002'
  const validRequest = { query: { siteId } }
  validator(validRequest, {}, (received) => { error = received })
  assert.equal(error, undefined)
  assert.deepEqual(validRequest.validated.query, { siteId })

  let invalidError
  validator({ query: { siteId: 'not-a-uuid' } }, {}, (received) => { invalidError = received })
  assert.equal(invalidError?.code, 'VALIDATION_ERROR')

  let unsupportedError
  validator({ query: { limit: '50' } }, {}, (received) => { unsupportedError = received })
  assert.equal(unsupportedError?.code, 'VALIDATION_ERROR')
})
