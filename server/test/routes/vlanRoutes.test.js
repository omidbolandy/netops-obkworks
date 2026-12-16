import assert from 'node:assert/strict'
import test from 'node:test'
import vlanRoutes from '../../src/routes/vlanRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'
import { createRequireCsrf } from '../../src/middlewares/requireCsrf.js'
import { createCsrfToken, createSessionToken, SESSION_COOKIE_NAME } from '../../src/utils/authentication.js'

const vlanId = '00000000-0000-4000-8000-000000000001'

function getRoute(path, method = 'get') {
  const layer = vlanRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods[method],
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('mounts authenticated read routes with existing vlans.read policy', () => {
  assert.equal(vlanRoutes.stack.length, 5)
  for (const path of ['/', '/:vlanId']) {
    const handlers = getRoute(path)
    assert.equal(handlers.length, 4)
    assert.equal(handlers[0].name, 'requireSession')
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, 'vlans', 'read'), true)
    }
    assert.equal(isAuthorized('invalid-role', 'vlans', 'read'), false)
    assert.equal(isAuthorized('viewer', 'vlans', 'create'), false)
  }
})

test('mounts Create and Update behind Session, CSRF, role, JSON, and validation middleware', () => {
  for (const [path, method, permission] of [
    ['/', 'post', 'create'],
    ['/:vlanId', 'patch', 'update'],
  ]) {
    const handlers = getRoute(path, method)
    assert.equal(handlers.length, 6)
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(handlers[1].name, 'requireCsrf')
    assert.equal(handlers[2].name, 'authorize')
    assert.equal(handlers[3].name, 'requireJson')
    assert.equal(handlers[4].name, 'requestValidationMiddleware')
    for (const role of ['admin', 'network-engineer']) {
      assert.equal(isAuthorized(role, 'vlans', permission), true)
    }
    assert.equal(isAuthorized('viewer', 'vlans', permission), false)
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
    auth: { userId: vlanId, role: 'admin' },
  }, {}, (error) => { forgedContextError = error })
  assert.equal(forgedContextError?.code, 'AUTHENTICATION_REQUIRED')
})

test('rejects unauthenticated VLAN Create and Update before handler execution', async () => {
  for (const [path, method] of [['/', 'post'], ['/:vlanId', 'patch']]) {
    let error
    await getRoute(path, method)[0]({ headers: {} }, {}, (received) => {
      error = received
    })
    assert.equal(error?.code, 'AUTHENTICATION_REQUIRED')
  }
})

test('validates VLAN UUID and rejects unsupported collection query parameters', () => {
  const listValidator = getRoute('/')[2]
  const detailValidator = getRoute('/:vlanId')[2]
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
  detailValidator({ params: { vlanId } }, {}, (received) => { validIdError = received })
  assert.equal(validIdError, undefined)

  let invalidIdError
  detailValidator({ params: { vlanId: 'invalid' } }, {}, (received) => {
    invalidIdError = received
  })
  assert.equal(invalidIdError?.code, 'VALIDATION_ERROR')
})

test('validates Create fields, range, nullable description, and rejects server-managed fields', () => {
  const validateCreate = getRoute('/', 'post')[4]
  const valid = {
    siteId: vlanId,
    vlanNumber: 4094,
    name: 'Production',
    description: null,
  }
  const validRequest = { body: valid }
  let error
  validateCreate(validRequest, {}, (received) => { error = received })
  assert.equal(error, undefined)
  assert.deepEqual(validRequest.validated.body, valid)

  for (const body of [
    { siteId: 'invalid', vlanNumber: 120, name: 'Production' },
    { siteId: vlanId, name: 'Production' },
    { siteId: vlanId, vlanNumber: 0, name: 'Production' },
    { siteId: vlanId, vlanNumber: 4095, name: 'Production' },
    { siteId: vlanId, vlanNumber: 1.5, name: 'Production' },
    { siteId: vlanId, vlanNumber: 120, name: ' ' },
    { siteId: vlanId, vlanNumber: 120, name: 'Production', description: 12 },
    { siteId: vlanId, vlanNumber: 120, name: 'Production', isActive: true },
    { siteId: vlanId, vlanNumber: 120, name: 'Production', id: vlanId },
  ]) {
    let validationError
    validateCreate({ body }, {}, (received) => { validationError = received })
    assert.equal(validationError?.code, 'VALIDATION_ERROR')
  }
})

test('validates Update mutable fields and rejects empty, immutable, and invalid payloads', () => {
  const validateUpdate = getRoute('/:vlanId', 'patch')[4]
  const validRequest = {
    params: { vlanId },
    body: { name: 'Production', description: null },
  }
  let error
  validateUpdate(validRequest, {}, (received) => { error = received })
  assert.equal(error, undefined)
  assert.deepEqual(validRequest.validated.body, validRequest.body)

  for (const body of [
    {},
    { name: ' ' },
    { name: 123 },
    { description: 123 },
    { siteId: vlanId },
    { vlanNumber: 120 },
    { id: vlanId },
    { updatedAt: '2026-01-01' },
  ]) {
    let validationError
    validateUpdate({ params: { vlanId }, body }, {}, (received) => {
      validationError = received
    })
    assert.equal(validationError?.code, 'VALIDATION_ERROR')
  }
})

test('rejects invalid Origin and CSRF proof, accepts a valid proof, and enforces JSON', () => {
  const requireCsrf = createRequireCsrf({ publicOrigin: 'https://netops.example.test' })
  const token = createSessionToken()
  const request = (origin, csrfToken) => ({
    headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
    get(name) {
      return name === 'origin' ? origin : csrfToken
    },
  })

  let originError
  requireCsrf(request('https://attacker.example.test', createCsrfToken(token)), {}, (received) => {
    originError = received
  })
  assert.equal(originError?.code, 'INVALID_ORIGIN')
  let csrfError
  requireCsrf(request('https://netops.example.test', 'invalid'), {}, (received) => {
    csrfError = received
  })
  assert.equal(csrfError?.code, 'CSRF_INVALID')
  let accepted
  requireCsrf(request('https://netops.example.test', createCsrfToken(token)), {}, (received) => {
    accepted = received
  })
  assert.equal(accepted, undefined)

  const requireJson = getRoute('/', 'post')[3]
  let contentTypeError
  requireJson({ is: () => false }, {}, (received) => { contentTypeError = received })
  assert.equal(contentTypeError?.statusCode, 415)
  assert.equal(contentTypeError?.code, 'UNSUPPORTED_MEDIA_TYPE')
})
