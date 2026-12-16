import assert from 'node:assert/strict'
import { mock, test } from 'node:test'

const moduleMockingAvailable = typeof mock.module === 'function'
const sessions = new Map()
const mockAuthService = {
  async hashPassword() {},
  async validateSession(token) {
    return sessions.get(token) ?? null
  },
}

if (moduleMockingAvailable) {
  mock.module(new URL('../../src/services/authService.js', import.meta.url).href, {
    exports: { authService: mockAuthService, hashPassword: mockAuthService.hashPassword },
  })
}

const [{ default: routes }, sessionMiddleware, csrfMiddleware, auth, authorization] = await Promise.all([
  import('../../src/routes/deviceTypeRoutes.js'),
  import('../../src/middlewares/requireSession.js'),
  import('../../src/middlewares/requireCsrf.js'),
  import('../../src/utils/authentication.js'),
  import('../../src/middlewares/authorize.js'),
])

function getRoute(path, method) {
  const layer = routes.stack.find(
    (entry) => entry.route?.path === path && entry.route.methods[method],
  )
  assert.ok(layer)
  return layer.route.stack.map((entry) => entry.handle)
}

function createResponse() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
  }
}

function runMiddleware(middleware, request, response = createResponse()) {
  return new Promise((resolve) => middleware(request, response, resolve))
}

test('preserves both Read routes and mounts Admin-only mutation routes with Session, CSRF, and validation', () => {
  assert.equal(routes.stack.length, 6)
  assert.deepEqual(
    routes.stack.map((layer) => `${Object.keys(layer.route.methods)[0]} ${layer.route.path}`),
    ['get /', 'get /lookup', 'get /:deviceTypeId', 'post /', 'patch /:deviceTypeId', 'post /:deviceTypeId/deactivate'],
  )
  assert.equal(getRoute('/lookup', 'get')[0].name, 'requireSession')

  for (const [path, method, action] of [
    ['/', 'post', 'create'],
    ['/:deviceTypeId', 'patch', 'update'],
    ['/:deviceTypeId/deactivate', 'post', 'deactivate'],
  ]) {
    const handlers = getRoute(path, method)
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(handlers[1], csrfMiddleware.requireCsrf)
    assert.equal(handlers.length, 6)
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(authorization.isAuthorized(role, 'deviceTypes', action), role === 'admin')
    }
    assert.equal(authorization.isAuthorized('invalid-role', 'deviceTypes', action), false)
  }

  assert.equal(getRoute('/', 'get').length, 4)
  assert.equal(getRoute('/:deviceTypeId', 'get').length, 4)
  assert.equal(routes.stack.some((layer) => layer.route?.methods.delete), false)
})

test('rejects missing, malformed, and invalid Sessions before mutation authorization', async () => {
  const requireSession = getRoute('/', 'post')[0]
  for (const headers of [{}, { cookie: `${auth.SESSION_COOKIE_NAME}=invalid` }]) {
    const error = await runMiddleware(requireSession, { headers })
    assert.equal(error?.code, 'AUTHENTICATION_REQUIRED')
  }

  const token = auth.createSessionToken()
  sessions.set(token, null)
  const response = createResponse()
  const error = await runMiddleware(requireSession, {
    headers: { cookie: `${auth.SESSION_COOKIE_NAME}=${token}` },
  }, response)
  assert.equal(error?.code, 'AUTHENTICATION_REQUIRED')
  assert.match(response.headers['Set-Cookie'], /Max-Age=0/)
})

test('permits only Admin for Create, Update, and Deactivate after server-side Session validation', async () => {
  const tokenByRole = new Map()
  for (const role of ['admin', 'network-engineer', 'viewer']) {
    const token = auth.createSessionToken()
    sessions.set(token, {
      user_id: '00000000-0000-4000-8000-000000000001',
      role_code: role,
    })
    tokenByRole.set(role, token)
  }

  for (const [path, method, action] of [
    ['/', 'post', 'create'],
    ['/:deviceTypeId', 'patch', 'update'],
    ['/:deviceTypeId/deactivate', 'post', 'deactivate'],
  ]) {
    const handlers = getRoute(path, method)
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      const request = {
        headers: {
          cookie: `${auth.SESSION_COOKIE_NAME}=${tokenByRole.get(role)}`,
        },
      }
      const sessionError = await runMiddleware(handlers[0], request)
      assert.equal(sessionError, undefined)
      const authorizationError = await runMiddleware(handlers[2], request)
      assert.equal(authorizationError?.code, role === 'admin' ? undefined : 'FORBIDDEN')
      assert.equal(authorization.isAuthorized(role, 'deviceTypes', action), role === 'admin')
    }
  }
})

test('requires a valid Origin and CSRF proof using the shared mutation middleware', async () => {
  const token = auth.createSessionToken()
  const middleware = csrfMiddleware.createRequireCsrf({
    publicOrigin: 'https://app.example.test',
  })
  for (const [origin, proof, expectedCode] of [
    [undefined, auth.createCsrfToken(token), 'INVALID_ORIGIN'],
    ['https://evil.example.test', auth.createCsrfToken(token), 'INVALID_ORIGIN'],
    ['https://app.example.test', undefined, 'CSRF_INVALID'],
  ]) {
    const request = {
      headers: { cookie: `${auth.SESSION_COOKIE_NAME}=${token}` },
      get(name) {
        if (name === 'origin') return origin
        if (name === 'x-csrf-token') return proof
        return undefined
      },
    }
    const error = await runMiddleware(middleware, request)
    assert.equal(error?.code, expectedCode)
  }
})

test('rejects invalid UUIDs, missing fields, immutable fields, and client Actor/Audit claims', async () => {
  const validateCreate = getRoute('/', 'post')[4]
  const validateUpdate = getRoute('/:deviceTypeId', 'patch')[4]
  const validateDeactivate = getRoute('/:deviceTypeId/deactivate', 'post')[4]

  for (const body of [
    {},
    { code: 'router' },
    { displayName: 'Router' },
    { code: 'router', displayName: 'Router', actorUserId: '00000000-0000-4000-8000-000000000001' },
    { code: 'router', displayName: 'Router', auditEvent: 'forged' },
  ]) {
    const error = await runMiddleware(validateCreate, { body })
    assert.equal(error?.code, 'VALIDATION_ERROR')
  }
  for (const body of [
    {},
    { displayName: 'Router', code: 'switch' },
    { displayName: 'Router', isActive: false },
    { displayName: 'Router', actorLabel: 'forged' },
    { displayName: 'Router', requestId: '00000000-0000-4000-8000-000000000001' },
  ]) {
    const error = await runMiddleware(validateUpdate, {
      params: { deviceTypeId: '00000000-0000-4000-8000-000000000001' },
      body,
    })
    assert.equal(error?.code, 'VALIDATION_ERROR')
  }
  for (const params of [
    { deviceTypeId: 'not-a-uuid' },
    { deviceTypeId: '00000000-0000-4000-8000-000000000001', extra: 'field' },
  ]) {
    const error = await runMiddleware(validateDeactivate, { params })
    assert.equal(error?.code, 'VALIDATION_ERROR')
  }
  const unexpectedDeactivateBody = await runMiddleware(validateDeactivate, {
    params: { deviceTypeId: '00000000-0000-4000-8000-000000000001' },
    body: { actorUserId: '00000000-0000-4000-8000-000000000001' },
  })
  assert.equal(unexpectedDeactivateBody?.code, 'VALIDATION_ERROR')
})
