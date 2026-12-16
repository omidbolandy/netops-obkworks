import assert from 'node:assert/strict'
import test from 'node:test'
import connectionRoutes from '../../src/routes/connectionRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'

const connectionId = '00000000-0000-4000-8000-000000000001'

function getRoute(path, method = 'get') {
  const layer = connectionRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods[method],
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('mounts authenticated read routes with existing Connections read policy', () => {
  assert.equal(connectionRoutes.stack.length, 6)
  for (const path of ['/', '/:connectionId']) {
    const handlers = getRoute(path)
    assert.equal(handlers.length, 4)
    assert.equal(handlers[0].name, 'requireSession')
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, 'connections', 'read'), true)
    }
    assert.equal(isAuthorized('invalid-role', 'connections', 'read'), false)
    assert.equal(isAuthorized('viewer', 'connections', 'create'), false)
  }
})

test('mounts Connection writes with existing Create and Update permissions', () => {
  for (const [path, method, action] of [
    ['/', 'post', 'create'],
    ['/:connectionId', 'patch', 'update'],
    ['/:connectionId/end', 'post', 'update'],
  ]) {
    const handlers = getRoute(path, method)
    assert.equal(handlers.length, 6)
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(handlers[1].name, 'requireCsrf')
    for (const role of ['admin', 'network-engineer']) {
      assert.equal(isAuthorized(role, 'connections', action), true)
    }
    assert.equal(isAuthorized('viewer', 'connections', action), false)
  }
})

test('validates Connection write bodies and rejects immutable or client-generated fields', () => {
  const createValidator = getRoute('/', 'post')[4]
  const updateValidator = getRoute('/:connectionId', 'patch')[4]
  const endValidator = getRoute('/:connectionId/end', 'post')[4]
  const validCreate = {
    interfaceAId: connectionId,
    interfaceBId: '00000000-0000-4000-8000-000000000002',
    description: null,
    verificationStatus: 'verified',
  }

  let validCreateError
  createValidator({ body: validCreate }, {}, (error) => { validCreateError = error })
  assert.equal(validCreateError, undefined)

  let unsupportedStatusError
  createValidator({
    body: { ...validCreate, verificationStatus: 'confirmed' },
  }, {}, (error) => { unsupportedStatusError = error })
  assert.equal(unsupportedStatusError?.code, 'VALIDATION_ERROR')

  let validStatusUpdateError
  updateValidator({
    params: { connectionId },
    body: { verificationStatus: 'verified' },
  }, {}, (error) => { validStatusUpdateError = error })
  assert.equal(validStatusUpdateError, undefined)

  let unsupportedStatusUpdateError
  updateValidator({
    params: { connectionId },
    body: { verificationStatus: 'confirmed' },
  }, {}, (error) => { unsupportedStatusUpdateError = error })
  assert.equal(unsupportedStatusUpdateError?.code, 'VALIDATION_ERROR')

  let immutableUpdateError
  updateValidator({
    params: { connectionId },
    body: { description: 'Updated', interfaceAId: connectionId },
  }, {}, (error) => { immutableUpdateError = error })
  assert.equal(immutableUpdateError?.code, 'VALIDATION_ERROR')

  let missingDescriptionError
  updateValidator({
    params: { connectionId },
    body: {},
  }, {}, (error) => { missingDescriptionError = error })
  assert.equal(missingDescriptionError?.code, 'VALIDATION_ERROR')

  let suppliedEndTimeError
  endValidator({
    params: { connectionId },
    body: { endedAt: '2026-01-01T00:00:00Z' },
  }, {}, (error) => { suppliedEndTimeError = error })
  assert.equal(suppliedEndTimeError?.code, 'VALIDATION_ERROR')
})

test('rejects unauthenticated and client-forged identity requests', async () => {
  let unauthenticatedError
  await getRoute('/')[0]({ headers: {} }, {}, (error) => {
    unauthenticatedError = error
  })
  assert.equal(unauthenticatedError?.code, 'AUTHENTICATION_REQUIRED')

  let forgedContextError
  await getRoute('/')[1]({
    auth: { userId: connectionId, role: 'admin' },
  }, {}, (error) => { forgedContextError = error })
  assert.equal(forgedContextError?.code, 'AUTHENTICATION_REQUIRED')
})

test('validates Connection UUID and rejects unsupported collection query parameters', () => {
  const listValidator = getRoute('/')[2]
  const detailValidator = getRoute('/:connectionId')[2]
  const listRequest = { query: {} }
  let error
  listValidator(listRequest, {}, (received) => { error = received })
  assert.equal(error, undefined)
  assert.deepEqual(listRequest.validated.query, { limit: 50, offset: 0, search: null })

  let invalidQueryError
  listValidator({ query: { unsupported: 'value' } }, {}, (received) => {
    invalidQueryError = received
  })
  assert.equal(invalidQueryError?.code, 'VALIDATION_ERROR')

  let validIdError
  detailValidator({
    params: { connectionId },
  }, {}, (received) => { validIdError = received })
  assert.equal(validIdError, undefined)

  let invalidIdError
  detailValidator({ params: { connectionId: 'invalid' } }, {}, (received) => {
    invalidIdError = received
  })
  assert.equal(invalidIdError?.code, 'VALIDATION_ERROR')
})
