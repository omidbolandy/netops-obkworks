import assert from 'node:assert/strict'
import test from 'node:test'
import interfaceRoutes from '../../src/routes/interfaceRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'
import { createRequireCsrf } from '../../src/middlewares/requireCsrf.js'
import { createCsrfToken, createSessionToken, SESSION_COOKIE_NAME } from '../../src/utils/authentication.js'

const interfaceId = '00000000-0000-4000-8000-000000000001'

function getRoute(path, method = 'get') {
  const layer = interfaceRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods[method],
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('mounts only authenticated read routes with interfaces.read authorization', () => {
  assert.equal(interfaceRoutes.stack.length, 5)
  for (const path of ['/', '/:interfaceId']) {
    const handlers = getRoute(path)
    assert.equal(handlers.length, 4)
    assert.equal(handlers[0].name, 'requireSession')
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, 'interfaces', 'read'), true)
    }
    assert.equal(isAuthorized('invalid-role', 'interfaces', 'read'), false)
    assert.equal(isAuthorized('admin', 'interfaces', 'create'), true)
    assert.equal(isAuthorized('network-engineer', 'interfaces', 'create'), true)
    assert.equal(isAuthorized('viewer', 'interfaces', 'create'), false)
  }
})

test('mounts write routes behind Session, CSRF, role, JSON, and validation middleware', () => {
  for (const [path, method, permission] of [
    ['/', 'post', 'create'],
    ['/:interfaceId', 'patch', 'update'],
  ]) {
    const handlers = getRoute(path, method)
    assert.equal(handlers.length, 6)
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(handlers[1].name, 'requireCsrf')
    assert.equal(handlers[2].name, 'authorize')
    assert.equal(handlers[3].name, 'requireJson')
    assert.equal(handlers[4].name, 'requestValidationMiddleware')

    for (const role of ['admin', 'network-engineer']) {
      assert.equal(isAuthorized(role, 'interfaces', permission), true)
    }
    assert.equal(isAuthorized('viewer', 'interfaces', permission), false)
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
    auth: { userId: interfaceId, role: 'admin' },
  }, {}, (error) => { forgedContextError = error })
  assert.equal(forgedContextError?.code, 'AUTHENTICATION_REQUIRED')
})

test('rejects unauthenticated Create and Update before write handlers', async () => {
  for (const [path, method] of [['/', 'post'], ['/:interfaceId', 'patch']]) {
    let error
    await getRoute(path, method)[0]({ headers: {} }, {}, (received) => {
      error = received
    })
    assert.equal(error?.code, 'AUTHENTICATION_REQUIRED')
  }
})

test('validates detail UUIDs and rejects unsupported collection query parameters', () => {
  const listValidator = getRoute('/')[2]
  const detailValidator = getRoute('/:interfaceId')[2]
  const listRequest = { query: {} }
  let error
  listValidator(listRequest, {}, (received) => { error = received })
  assert.equal(error, undefined)
  assert.deepEqual(listRequest.validated.query, { limit: 50, offset: 0, search: null })

  let invalidQueryError
  listValidator({ query: { deviceId: '00000000-0000-4000-8000-000000000002' } }, {}, (received) => {
    invalidQueryError = received
  })
  assert.equal(invalidQueryError?.code, 'VALIDATION_ERROR')

  let validIdError
  detailValidator({ params: { interfaceId } }, {}, (received) => { validIdError = received })
  assert.equal(validIdError, undefined)

  let invalidIdError
  detailValidator({ params: { interfaceId: 'invalid' } }, {}, (received) => {
    invalidIdError = received
  })
  assert.equal(invalidIdError?.code, 'VALIDATION_ERROR')
})

test('rejects invalid Origin and CSRF proof, and accepts a valid same-origin proof', () => {
  const requireCsrf = createRequireCsrf({ publicOrigin: 'https://netops.example.test' })
  const token = createSessionToken()
  function request(origin, csrfToken) {
    return {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      get(name) {
        return name === 'origin' ? origin : csrfToken
      },
    }
  }

  let originError
  requireCsrf(request('https://attacker.example.test', createCsrfToken(token)), {}, (error) => {
    originError = error
  })
  assert.equal(originError?.code, 'INVALID_ORIGIN')

  let csrfError
  requireCsrf(request('https://netops.example.test', 'invalid'), {}, (error) => {
    csrfError = error
  })
  assert.equal(csrfError?.code, 'CSRF_INVALID')

  let validError
  requireCsrf(request('https://netops.example.test', createCsrfToken(token)), {}, (error) => {
    validError = error
  })
  assert.equal(validError, undefined)
})

test('write route requires JSON and validates allowed fields, nullability, and immutable fields', () => {
  const postHandlers = getRoute('/', 'post')
  const patchHandlers = getRoute('/:interfaceId', 'patch')
  const requireJson = postHandlers[3]
  const validateCreate = postHandlers[4]
  const validateUpdate = patchHandlers[4]

  let contentTypeError
  requireJson({ is: () => false }, {}, (error) => { contentTypeError = error })
  assert.equal(contentTypeError?.statusCode, 415)
  let jsonAccepted
  requireJson({ is: () => true }, {}, (error) => { jsonAccepted = error })
  assert.equal(jsonAccepted, undefined)

  const validCreateRequest = {
    body: {
      deviceId: interfaceId,
      name: 'Ethernet1',
      vlanMode: null,
      macAddress: null,
      description: null,
    },
  }
  let createError
  validateCreate(validCreateRequest, {}, (error) => { createError = error })
  assert.equal(createError, undefined)
  assert.deepEqual(validCreateRequest.validated.body, validCreateRequest.body)

  for (const body of [
    { deviceId: interfaceId, name: 'Ethernet1', siteId: interfaceId },
    { deviceId: interfaceId, name: 'Ethernet1', administrativeStatus: 'enabled' },
    { deviceId: interfaceId, name: 'Ethernet1', vlanMode: 'invalid' },
    { deviceId: interfaceId, name: 'Ethernet1', macAddress: 'invalid' },
  ]) {
    let error
    validateCreate({ body }, {}, (received) => { error = received })
    assert.equal(error?.code, 'VALIDATION_ERROR')
  }

  const validUpdateRequest = {
    params: { interfaceId },
    body: { administrativeStatus: 'disabled', vlanMode: null, description: null },
  }
  let updateError
  validateUpdate(validUpdateRequest, {}, (error) => { updateError = error })
  assert.equal(updateError, undefined)
  assert.deepEqual(validUpdateRequest.validated.body, validUpdateRequest.body)

  for (const body of [
    { deviceId: interfaceId },
    { siteId: interfaceId },
    { operationalStatus: 'up' },
    { administrativeStatus: 'inactive' },
    { vlanMode: 'invalid' },
    { macAddress: 'invalid' },
    {},
  ]) {
    let error
    validateUpdate({ params: { interfaceId }, body }, {}, (received) => { error = received })
    assert.equal(error?.code, 'VALIDATION_ERROR')
  }
})
