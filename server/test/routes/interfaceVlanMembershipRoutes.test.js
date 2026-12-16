import assert from 'node:assert/strict'
import test from 'node:test'
import interfaceVlanMembershipRoutes from '../../src/routes/interfaceVlanMembershipRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'

const membershipId = '00000000-0000-4000-8000-000000000001'

function getRoute(path, method = 'get') {
  const layer = interfaceVlanMembershipRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods[method],
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('mounts authenticated read routes with existing interfaceVlanMemberships.read policy', () => {
  assert.equal(interfaceVlanMembershipRoutes.stack.length, 6)
  for (const path of ['/', '/:membershipId']) {
    const handlers = getRoute(path)
    assert.equal(handlers.length, 4)
    assert.equal(handlers[0].name, 'requireSession')
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, 'interfaceVlanMemberships', 'read'), true)
    }
    assert.equal(isAuthorized('invalid-role', 'interfaceVlanMemberships', 'read'), false)
    assert.equal(isAuthorized('viewer', 'interfaceVlanMemberships', 'create'), false)
  }
})

test('mounts write routes with Session, CSRF, role, content-type and validation gates', () => {
  for (const [path, method, permission] of [
    ['/', 'post', 'create'],
    ['/:membershipId', 'patch', 'update'],
    ['/:membershipId', 'delete', 'remove'],
  ]) {
    const handlers = getRoute(path, method)
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(handlers[1].name, 'requireCsrf')
    assert.equal(handlers[2].name, 'authorize')
    if (method !== 'delete') assert.equal(handlers[3].name, 'requireJson')
    for (const role of ['admin', 'network-engineer']) {
      assert.equal(isAuthorized(role, 'interfaceVlanMemberships', permission), true)
    }
    assert.equal(isAuthorized('viewer', 'interfaceVlanMemberships', permission), false)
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
    auth: { userId: membershipId, role: 'admin' },
  }, {}, (error) => { forgedContextError = error })
  assert.equal(forgedContextError?.code, 'AUTHENTICATION_REQUIRED')
})

test('validates Membership UUID and rejects unsupported collection query parameters', () => {
  const listValidator = getRoute('/')[2]
  const detailValidator = getRoute('/:membershipId')[2]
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
  detailValidator({ params: { membershipId } }, {}, (received) => { validIdError = received })
  assert.equal(validIdError, undefined)

  let invalidIdError
  detailValidator({ params: { membershipId: 'invalid' } }, {}, (received) => {
    invalidIdError = received
  })
  assert.equal(invalidIdError?.code, 'VALIDATION_ERROR')
})

test('validates Create and Update fields and rejects ownership or server-managed fields', () => {
  const validateCreate = getRoute('/', 'post')[4]
  const valid = {
    interfaceId: membershipId,
    vlanId: '00000000-0000-4000-8000-000000000002',
    membershipMode: 'tagged',
  }
  const request = { body: valid }
  let error
  validateCreate(request, {}, (received) => { error = received })
  assert.equal(error, undefined)
  assert.deepEqual(request.validated.body, valid)

  for (const body of [
    { ...valid, siteId: membershipId },
    { ...valid, id: membershipId },
    { ...valid, createdAt: '2026-01-01' },
    { ...valid, membershipMode: 'invalid' },
    { interfaceId: 'bad', vlanId: valid.vlanId, membershipMode: 'tagged' },
  ]) {
    let validationError
    validateCreate({ body }, {}, (received) => { validationError = received })
    assert.equal(validationError?.code, 'VALIDATION_ERROR')
  }

  const validateUpdate = getRoute('/:membershipId', 'patch')[4]
  for (const body of [
    { membershipMode: 'native' },
    { membershipMode: 'access', vlanId: valid.vlanId },
    {},
    { membershipMode: 'invalid' },
  ]) {
    let validationError
    validateUpdate({ params: { membershipId }, body }, {}, (received) => {
      validationError = received
    })
    if (Object.keys(body).length === 1 && body.membershipMode === 'native') {
      assert.equal(validationError, undefined)
    } else {
      assert.equal(validationError?.code, 'VALIDATION_ERROR')
    }
  }
})

test('rejects request bodies on Remove and checks mutation JSON content type', () => {
  const validateEmptyBody = getRoute('/:membershipId', 'delete')[3]
  let validationError
  validateEmptyBody({ body: { requestId: membershipId } }, {}, (error) => {
    validationError = error
  })
  assert.equal(validationError?.code, 'VALIDATION_ERROR')

  const requireJson = getRoute('/', 'post')[3]
  let contentTypeError
  requireJson({ is: () => false }, {}, (error) => { contentTypeError = error })
  assert.equal(contentTypeError?.code, 'UNSUPPORTED_MEDIA_TYPE')
})
