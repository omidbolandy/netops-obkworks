import assert from 'node:assert/strict'
import test from 'node:test'
import userManagementRoutes from '../../src/routes/userManagementRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'
import { createRequireCsrf, requireCsrf } from '../../src/middlewares/requireCsrf.js'
import {
  createCsrfToken,
  createSessionToken,
  SESSION_COOKIE_NAME,
} from '../../src/utils/authentication.js'

function getRoute(path, method = 'get') {
  const layer = userManagementRoutes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods[method],
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

test('mounts authenticated User routes with Admin-only read and mutation authorization', () => {
  const listHandlers = getRoute('/')
  const detailHandlers = getRoute('/:userId')
  const createHandlers = getRoute('/', 'post')
  const profileHandlers = getRoute('/:userId', 'patch')
  const roleHandlers = getRoute('/:userId/role', 'patch')
  const passwordHandlers = getRoute('/:userId/password', 'patch')
  const revokeSessionsHandlers = getRoute('/:userId/revoke-sessions', 'post')

  assert.equal(userManagementRoutes.stack.length, 7)
  assert.equal(listHandlers.length, 4)
  assert.equal(detailHandlers.length, 4)
  for (const handlers of [listHandlers, detailHandlers]) {
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(isAuthorized('admin', 'users', 'read'), true)
    assert.equal(isAuthorized('network-engineer', 'users', 'read'), false)
    assert.equal(isAuthorized('viewer', 'users', 'read'), false)
  }
  assert.equal(createHandlers[0].name, 'requireSession')
  assert.equal(createHandlers[1], requireCsrf)
  assert.equal(isAuthorized('admin', 'users', 'provision'), true)
  assert.equal(isAuthorized('network-engineer', 'users', 'provision'), false)
  assert.equal(isAuthorized('viewer', 'users', 'provision'), false)
  assert.equal(profileHandlers[0].name, 'requireSession')
  assert.equal(profileHandlers[1], requireCsrf)
  assert.equal(isAuthorized('admin', 'users', 'update'), true)
  assert.equal(isAuthorized('network-engineer', 'users', 'update'), false)
  assert.equal(isAuthorized('viewer', 'users', 'update'), false)
  assert.equal(roleHandlers[0].name, 'requireSession')
  assert.equal(roleHandlers[1], requireCsrf)
  assert.equal(isAuthorized('admin', 'roles', 'assign'), true)
  assert.equal(isAuthorized('network-engineer', 'roles', 'assign'), false)
  assert.equal(isAuthorized('viewer', 'roles', 'assign'), false)
  assert.equal(passwordHandlers[0].name, 'requireSession')
  assert.equal(passwordHandlers[1], requireCsrf)
  assert.equal(isAuthorized('admin', 'users', 'resetPassword'), true)
  assert.equal(isAuthorized('network-engineer', 'users', 'resetPassword'), false)
  assert.equal(isAuthorized('viewer', 'users', 'resetPassword'), false)
  assert.equal(revokeSessionsHandlers[0].name, 'requireSession')
  assert.equal(revokeSessionsHandlers[1], requireCsrf)
  assert.equal(isAuthorized('admin', 'users', 'revokeSessions'), true)
  assert.equal(isAuthorized('network-engineer', 'users', 'revokeSessions'), false)
  assert.equal(isAuthorized('viewer', 'users', 'revokeSessions'), false)
})

test('rejects unauthenticated access before authorization or controller execution', async () => {
  const [requireSession] = getRoute('/')
  let error

  await requireSession({ headers: {} }, {}, (received) => {
    error = received
  })

  assert.equal(error?.code, 'AUTHENTICATION_REQUIRED')
})

test('validates pagination and User IDs without accepting extra query fields', async () => {
  const [,, validateList] = getRoute('/')
  const [,, validateUserId] = getRoute('/:userId')
  const listRequest = { query: { limit: '25', offset: '50' } }
  const detailRequest = {
    params: { userId: '00000000-0000-4000-8000-000000000001' },
  }
  let listError
  let detailError

  validateList(listRequest, {}, (error) => { listError = error })
  validateUserId(detailRequest, {}, (error) => { detailError = error })

  assert.equal(listError, undefined)
  assert.equal(detailError, undefined)
  assert.deepEqual(listRequest.validated.query, { limit: 25, offset: 50 })
  assert.deepEqual(detailRequest.validated.params, detailRequest.params)

  for (const query of [
    { limit: '0' },
    { limit: '101' },
    { offset: '-1' },
    { unexpected: 'value' },
  ]) {
    let error
    validateList({ query }, {}, (received) => { error = received })
    assert.equal(error?.code, 'VALIDATION_ERROR')
  }

  let invalidIdError
  validateUserId({ params: { userId: 'not-a-uuid' } }, {}, (error) => {
    invalidIdError = error
  })
  assert.equal(invalidIdError?.code, 'VALIDATION_ERROR')
})

test('rejects Actor identity and immutable fields from mutation request bodies', () => {
  const createValidator = getRoute('/', 'post').at(-2)
  const profileValidator = getRoute('/:userId', 'patch').at(-2)
  const roleValidator = getRoute('/:userId/role', 'patch').at(-2)
  const passwordValidator = getRoute('/:userId/password', 'patch').at(-2)
  for (const [validator, body] of [
    [createValidator, {
      email: 'person@example.test',
      displayName: 'Person',
      roleCode: 'viewer',
      password: 'long-enough-password',
      actorUserId: '00000000-0000-4000-8000-000000000001',
    }],
    [profileValidator, { displayName: 'Name', email: 'changed@example.test' }],
    [profileValidator, { displayName: 'Name', roleCode: 'admin' }],
    [roleValidator, { roleCode: 'owner' }],
    [roleValidator, { roleCode: 'viewer', actorLabel: 'forged' }],
    [passwordValidator, { newPassword: 'a sufficiently long password', actorUserId: '00000000-0000-4000-8000-000000000001' }],
    [passwordValidator, { newPassword: 'a sufficiently long password', role: 'admin' }],
    [passwordValidator, { password: 'a sufficiently long password' }],
  ]) {
    let error
    validator({ body }, {}, (received) => { error = received })
    assert.equal(error?.code, 'VALIDATION_ERROR')
  }
})

test('registers the target Session-revocation route with strict request validation', () => {
  const handlers = getRoute('/:userId/revoke-sessions', 'post')
  assert.equal(handlers[0].name, 'requireSession')
  assert.equal(handlers[1], requireCsrf)
  assert.equal(handlers[2].name, 'authorize')
  assert.equal(handlers[3].name, 'requireJson')
  assert.equal(handlers[4].name, 'requireEmptyJsonObject')
  assert.equal(handlers.length, 7)

  const validate = handlers[5]
  const validRequest = {
    params: { userId: '00000000-0000-4000-8000-000000000001' },
    query: {},
    body: {},
  }
  let validError
  validate(validRequest, {}, (error) => { validError = error })
  assert.equal(validError, undefined)
  assert.deepEqual(validRequest.validated, {
    params: validRequest.params,
    query: {},
    body: {},
  })

  for (const request of [
    { params: { userId: 'invalid' }, query: {}, body: {} },
    {
      params: { userId: '00000000-0000-4000-8000-000000000001' },
      query: { includeExpired: 'true' },
      body: {},
    },
    {
      params: { userId: '00000000-0000-4000-8000-000000000001' },
      query: {},
      body: { sessionId: 'client-controlled' },
    },
  ]) {
    let error
    validate(request, {}, (received) => { error = received })
    assert.equal(error?.code, 'VALIDATION_ERROR')
  }

  let nullBodyError
  handlers[4]({ body: null }, {}, (error) => { nullBodyError = error })
  assert.equal(nullBodyError?.code, 'VALIDATION_ERROR')
})

test('requires valid CSRF proof and JSON for target Session revocation', () => {
  const handlers = getRoute('/:userId/revoke-sessions', 'post')
  const token = createSessionToken()
  const csrfMiddleware = createRequireCsrf({ publicOrigin: 'https://app.example.test' })
  for (const proof of [undefined, 'invalid-proof']) {
    let csrfError
    csrfMiddleware({
      headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      get(name) {
        if (name === 'origin') return 'https://app.example.test'
        if (name === 'x-csrf-token') return proof
        return undefined
      },
    }, {}, (error) => { csrfError = error })
    assert.equal(csrfError?.code, 'CSRF_INVALID')
  }

  let validCsrfError
  csrfMiddleware({
    headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
    get(name) {
      if (name === 'origin') return 'https://app.example.test'
      if (name === 'x-csrf-token') return createCsrfToken(token)
      return undefined
    },
  }, {}, (error) => { validCsrfError = error })
  assert.equal(validCsrfError, undefined)

  let contentTypeError
  handlers[3]({
    is: () => false,
  }, {}, (error) => { contentTypeError = error })
  assert.equal(contentTypeError?.code, 'UNSUPPORTED_MEDIA_TYPE')
})
