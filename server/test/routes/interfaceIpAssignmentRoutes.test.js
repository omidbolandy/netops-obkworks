import assert from 'node:assert/strict'
import test from 'node:test'
import interfaceIpAssignmentRoutes from '../../src/routes/interfaceIpAssignmentRoutes.js'
import { interfaceIpAssignmentController } from '../../src/controllers/interfaceIpAssignmentController.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'

const assignmentId = '00000000-0000-4000-8000-000000000001'

function getRoute(path, method = 'get') {
  const layer = interfaceIpAssignmentRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods[method],
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('mounts authenticated read routes with existing interfaceIpAssignments.read policy', () => {
  assert.equal(interfaceIpAssignmentRoutes.stack.length, 5)
  for (const path of ['/', '/:assignmentId']) {
    const handlers = getRoute(path)
    assert.equal(handlers.length, 4)
    assert.equal(handlers[0].name, 'requireSession')
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, 'interfaceIpAssignments', 'read'), true)
    }
  }
})

test('mounts write routes with Session, CSRF, role, and content-type gates', () => {
  for (const [path, method, permission] of [
    ['/', 'post', 'create'],
    ['/:assignmentId/release', 'post', 'update'],
  ]) {
    const handlers = getRoute(path, method)
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(handlers[1].name, 'requireCsrf')
    assert.equal(handlers[2].name, 'authorize')
    assert.equal(handlers[3].name, 'requireJson')
    for (const role of ['admin', 'network-engineer']) {
      assert.equal(isAuthorized(role, 'interfaceIpAssignments', permission), true)
    }
    assert.equal(isAuthorized('viewer', 'interfaceIpAssignments', permission), false)
  }
  for (const role of ['admin', 'network-engineer', 'viewer']) {
    assert.equal(isAuthorized(role, 'interfaceIpAssignments', 'remove'), false)
  }
})

test('dispatches Assignment Create and Release to their matching controller operations', () => {
  for (const [path, controller] of [
    ['/', interfaceIpAssignmentController.createInterfaceIpAssignment],
    ['/:assignmentId/release', interfaceIpAssignmentController.releaseInterfaceIpAssignment],
  ]) {
    const layer = interfaceIpAssignmentRoutes.stack.find(
      (entry) => entry.route?.path === path && entry.route.methods.post,
    )
    assert.ok(layer)
    assert.equal(layer.route.stack.at(-1).handle, controller)
  }
})

test('validates assignment IDs and creation payloads', () => {
  const listValidator = getRoute('/')[2]
  const detailValidator = getRoute('/:assignmentId')[2]
  const listRequest = { query: {} }
  let error
  listValidator(listRequest, {}, (received) => { error = received })
  assert.equal(error, undefined)
  assert.deepEqual(listRequest.validated.query, { limit: 50, offset: 0, search: null })

  let validSiteError
  listValidator({ query: { siteId: assignmentId } }, {}, (received) => {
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
  detailValidator({ params: { assignmentId } }, {}, (received) => { validIdError = received })
  assert.equal(validIdError, undefined)

  const createLayer = interfaceIpAssignmentRoutes.stack.find(
    (entry) => entry.route?.path === '/' && entry.route.methods.post,
  )
  const createValidator = createLayer.route.stack.find((entry) => entry.handle.name === 'requestValidationMiddleware').handle
  const createRequest = { body: { interfaceId: assignmentId, ipAddressId: '00000000-0000-4000-8000-000000000002' } }
  let createError
  createValidator(createRequest, {}, (received) => { createError = received })
  assert.equal(createError, undefined)
  assert.deepEqual(createRequest.validated.body, {
    interfaceId: assignmentId,
    ipAddressId: '00000000-0000-4000-8000-000000000002',
  })
})
