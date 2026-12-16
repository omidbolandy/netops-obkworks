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

const [{ default: routes }, csrf, auth, authorization] = await Promise.all([
  import('../../src/routes/siteRoutes.js'),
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

function runMiddleware(middleware, request, response = { setHeader() {} }) {
  return new Promise((resolve) => middleware(request, response, resolve))
}

test('preserves both Read routes and mounts the three protected write routes', () => {
  assert.equal(routes.stack.length, 6)
  assert.deepEqual(
    routes.stack.map((layer) => `${Object.keys(layer.route.methods)[0]} ${layer.route.path}`),
    ['get /', 'get /lookup', 'get /:siteId', 'post /', 'patch /:siteId', 'post /:siteId/deactivate'],
  )
  assert.equal(getRoute('/lookup', 'get')[0].name, 'requireSession')
  for (const [path, method] of [
    ['/', 'post'],
    ['/:siteId', 'patch'],
    ['/:siteId/deactivate', 'post'],
  ]) {
    const handlers = getRoute(path, method)
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(handlers[1], csrf.requireCsrf)
    assert.equal(handlers.length, 6)
  }
  assert.equal(routes.stack.some((layer) => layer.route?.methods.delete), false)
})

test('applies Admin and Network Engineer Create/Update and Admin-only Deactivate permissions', async () => {
  const tokens = new Map()
  for (const role of ['admin', 'network-engineer', 'viewer']) {
    const token = auth.createSessionToken()
    sessions.set(token, {
      user_id: '00000000-0000-4000-8000-000000000001',
      role_code: role,
    })
    tokens.set(role, token)
  }

  for (const [path, method, action, permitted] of [
    ['/', 'post', 'create', ['admin', 'network-engineer']],
    ['/:siteId', 'patch', 'update', ['admin', 'network-engineer']],
    ['/:siteId/deactivate', 'post', 'deactivate', ['admin']],
  ]) {
    const handlers = getRoute(path, method)
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      const request = {
        headers: { cookie: `${auth.SESSION_COOKIE_NAME}=${tokens.get(role)}` },
      }
      assert.equal(await runMiddleware(handlers[0], request), undefined)
      const error = await runMiddleware(handlers[2], request)
      assert.equal(error?.code, permitted.includes(role) ? undefined : 'FORBIDDEN')
      assert.equal(authorization.isAuthorized(role, 'sites', action), permitted.includes(role))
    }
  }
})

test('rejects missing and invalid Sessions before mutation handlers', async () => {
  const requireSession = getRoute('/', 'post')[0]
  assert.equal((await runMiddleware(requireSession, { headers: {} }))?.code, 'AUTHENTICATION_REQUIRED')

  const invalidToken = auth.createSessionToken()
  sessions.set(invalidToken, null)
  assert.equal((await runMiddleware(requireSession, {
    headers: { cookie: `${auth.SESSION_COOKIE_NAME}=${invalidToken}` },
  }))?.code, 'AUTHENTICATION_REQUIRED')
})

test('requires a valid Origin and CSRF proof for mutation requests', async () => {
  const middleware = csrf.createRequireCsrf({ publicOrigin: 'https://app.example.test' })
  const token = auth.createSessionToken()
  for (const [origin, proof, expectedCode] of [
    [undefined, auth.createCsrfToken(token), 'INVALID_ORIGIN'],
    ['https://other.example.test', auth.createCsrfToken(token), 'INVALID_ORIGIN'],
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
    assert.equal((await runMiddleware(middleware, request))?.code, expectedCode)
  }
})

test('validates required fields, supported nullable metadata, immutable values, and claims', async () => {
  const createValidator = getRoute('/', 'post')[4]
  const updateValidator = getRoute('/:siteId', 'patch')[4]
  const deactivateValidator = getRoute('/:siteId/deactivate', 'post')[4]
  const siteId = '00000000-0000-4000-8000-000000000001'

  for (const body of [
    {},
    { code: 'BRANCH-1' },
    { displayName: 'Branch One' },
    { code: 'BRANCH-1', displayName: 'Branch One', actorUserId: siteId },
    { code: 'BRANCH-1', displayName: 'Branch One', auditEvent: 'forged' },
    { code: 'BRANCH-1', displayName: 'Branch One', timezone: 42 },
  ]) {
    assert.equal((await runMiddleware(createValidator, { body }))?.code, 'VALIDATION_ERROR')
  }

  const createRequest = {
    body: {
      code: ' Branch-1 ',
      displayName: 'Branch One',
      address: null,
      timezone: 'Asia/Tehran',
    },
  }
  assert.equal(await runMiddleware(createValidator, createRequest), undefined)
  assert.deepEqual(createRequest.validated.body, {
    code: ' Branch-1 ',
    displayName: 'Branch One',
    address: null,
    timezone: 'Asia/Tehran',
  })

  for (const body of [
    {},
    { displayName: 'Updated', code: 'NEW-CODE' },
    { displayName: 'Updated', siteType: 'branch' },
    { displayName: 'Updated', isActive: false },
    { displayName: 'Updated', actorLabel: 'forged' },
    { displayName: 'Updated', requestId: siteId },
  ]) {
    assert.equal((await runMiddleware(updateValidator, {
      params: { siteId },
      body,
    }))?.code, 'VALIDATION_ERROR')
  }
  for (const params of [{ siteId: 'invalid' }, { siteId, extra: true }]) {
    assert.equal((await runMiddleware(deactivateValidator, {
      params,
      body: {},
    }))?.code, 'VALIDATION_ERROR')
  }
  assert.equal((await runMiddleware(deactivateValidator, {
    params: { siteId },
    body: { actorUserId: siteId },
  }))?.code, 'VALIDATION_ERROR')
})

test('requires JSON content type for mutations', () => {
  const requireJson = getRoute('/', 'post')[3]
  let error
  requireJson({ is: () => false }, {}, (value) => { error = value })
  assert.equal(error?.code, 'UNSUPPORTED_MEDIA_TYPE')
  requireJson({ is: () => true }, {}, (value) => { error = value })
  assert.equal(error, undefined)
})
