import assert from 'node:assert/strict'
import test from 'node:test'
import auditLogRoutes from '../../src/routes/auditLogRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'

function getRoute(path) {
  const layer = auditLogRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods.get,
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('mounts only authenticated Admin-only read endpoints', () => {
  assert.equal(auditLogRoutes.stack.length, 2)
  for (const path of ['/', '/:auditLogId']) {
    const handlers = getRoute(path)
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(isAuthorized('admin', 'auditLogs', 'read'), true)
    assert.equal(isAuthorized('network-engineer', 'auditLogs', 'read'), false)
    assert.equal(isAuthorized('viewer', 'auditLogs', 'read'), false)
  }
})

test('rejects unauthenticated requests before authorization or controller execution', async () => {
  let error
  await getRoute('/')[0]({ headers: {} }, {}, (received) => { error = received })
  assert.equal(error?.code, 'AUTHENTICATION_REQUIRED')
})

test('validates Audit identifiers, supported query fields, pagination, and UUID filters', () => {
  const listValidator = getRoute('/')[2]
  const detailValidator = getRoute('/:auditLogId')[2]
  const request = {
    query: {
      limit: '100',
      offset: '20',
      action: 'user.created',
      actorUserId: '00000000-0000-4000-8000-000000000001',
      targetUserId: '00000000-0000-4000-8000-000000000002',
      from: '2026-01-01T00:00:00Z',
    },
  }
  let error
  listValidator(request, {}, (received) => { error = received })
  assert.equal(error, undefined)
  assert.equal(request.validated.query.limit, 100)
  assert.equal(request.validated.query.offset, 20)
  assert.equal(request.validated.query.action, 'user.created')

  for (const query of [
    { limit: '0' },
    { limit: '101' },
    { offset: '-1' },
    { actorUserId: 'invalid' },
    { unknownFilter: 'value' },
  ]) {
    let validationError
    listValidator({ query }, {}, (received) => { validationError = received })
    assert.equal(validationError?.code, 'VALIDATION_ERROR')
  }

  let validIdError
  detailValidator({
    params: { auditLogId: '00000000-0000-4000-8000-000000000003' },
  }, {}, (received) => { validIdError = received })
  assert.equal(validIdError, undefined)

  let invalidIdError
  detailValidator({ params: { auditLogId: 'invalid' } }, {}, (received) => {
    invalidIdError = received
  })
  assert.equal(invalidIdError?.code, 'VALIDATION_ERROR')
})
