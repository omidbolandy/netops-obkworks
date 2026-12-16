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
  import('../../src/routes/deviceRoutes.js'),
  import('../../src/middlewares/requireCsrf.js'),
  import('../../src/utils/authentication.js'),
  import('../../src/middlewares/authorize.js'),
])

const deviceId = '00000000-0000-4000-8000-000000000001'
const siteId = '00000000-0000-4000-8000-000000000002'
const deviceTypeId = '00000000-0000-4000-8000-000000000003'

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
    ['get /', 'get /lookup', 'get /:deviceId', 'post /', 'patch /:deviceId', 'patch /:deviceId/status'],
  )
  assert.equal(getRoute('/lookup', 'get')[0].name, 'requireSession')
  for (const [path, method] of [
    ['/', 'post'],
    ['/:deviceId', 'patch'],
    ['/:deviceId/status', 'patch'],
  ]) {
    const handlers = getRoute(path, method)
    assert.equal(handlers[0].name, 'requireSession')
    assert.equal(handlers[1], csrf.requireCsrf)
    assert.equal(handlers.length, 6)
  }
})

test('Create and Update allow Admin and Network Engineer while Viewer is denied', async () => {
  const tokens = new Map()
  for (const role of ['admin', 'network-engineer', 'viewer']) {
    const token = auth.createSessionToken()
    sessions.set(token, {
      user_id: '00000000-0000-4000-8000-000000000004',
      role_code: role,
    })
    tokens.set(role, token)
  }

  for (const [path, method, action, permitted] of [
    ['/', 'post', 'create', ['admin', 'network-engineer']],
    ['/:deviceId', 'patch', 'update', ['admin', 'network-engineer']],
    ['/:deviceId/status', 'patch', 'setStatus', ['admin', 'network-engineer']],
  ]) {
    const handlers = getRoute(path, method)
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      const request = {
        headers: { cookie: `${auth.SESSION_COOKIE_NAME}=${tokens.get(role)}` },
      }
      assert.equal(await runMiddleware(handlers[0], request), undefined)
      const error = await runMiddleware(handlers[2], request)
      assert.equal(error?.code, permitted.includes(role) ? undefined : 'FORBIDDEN')
      assert.equal(authorization.isAuthorized(role, 'devices', action), permitted.includes(role))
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

test('requires a valid Origin and session-bound CSRF proof for mutation requests', async () => {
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

test('validates Create fields and rejects client-managed or unknown claims', async () => {
  const validator = getRoute('/', 'post')[4]
  for (const body of [
    {},
    { siteId, deviceTypeId },
    { siteId: 'invalid', deviceTypeId, name: 'Router' },
    { siteId, deviceTypeId, name: 'Router', status: 'inactive' },
    { siteId, deviceTypeId, name: 'Router', id: deviceId },
    { siteId, deviceTypeId, name: 'Router', createdAt: 'now' },
    { siteId, deviceTypeId, name: 'Router', actorUserId: deviceId },
    { siteId, deviceTypeId, name: 'Router', requestId: deviceId },
    { siteId, deviceTypeId, name: 'Router', hostname: 12 },
  ]) {
    assert.equal((await runMiddleware(validator, { body }))?.code, 'VALIDATION_ERROR')
  }

  const request = {
    body: {
      siteId,
      deviceTypeId,
      name: 'Router',
      hostname: null,
      manufacturer: 'Maker',
    },
  }
  assert.equal(await runMiddleware(validator, request), undefined)
  assert.deepEqual(request.validated.body, {
    siteId,
    deviceTypeId,
    name: 'Router',
    hostname: null,
    manufacturer: 'Maker',
  })
})

test('Update accepts nullable mutable fields and rejects immutable, unknown, and empty bodies', async () => {
  const validator = getRoute('/:deviceId', 'patch')[4]
  for (const body of [
    {},
    { siteId },
    { deviceTypeId },
    { status: 'inactive' },
    { id: deviceId },
    { updatedAt: 'now' },
    { actorUserId: deviceId },
    { requestId: deviceId },
    { name: ' ' },
    { serialNumber: 7 },
  ]) {
    assert.equal((await runMiddleware(validator, {
      params: { deviceId },
      body,
    }))?.code, 'VALIDATION_ERROR')
  }

  const request = { params: { deviceId }, body: { hostname: null, serialNumber: 'SN-2' } }
  assert.equal(await runMiddleware(validator, request), undefined)
  assert.deepEqual(request.validated.body, { hostname: null, serialNumber: 'SN-2' })
})

test('status route accepts only approved target values and rejects client claims', async () => {
  const validator = getRoute('/:deviceId/status', 'patch')[4]
  for (const body of [
    {},
    { status: 'unknown' },
    { status: 'active', actorUserId: deviceId },
    { status: 'inactive', requestId: deviceId },
  ]) {
    assert.equal((await runMiddleware(validator, {
      params: { deviceId },
      body,
    }))?.code, 'VALIDATION_ERROR')
  }
  for (const status of ['active', 'inactive', 'maintenance']) {
    const request = { params: { deviceId }, body: { status } }
    assert.equal(await runMiddleware(validator, request), undefined)
    assert.deepEqual(request.validated.body, { status })
  }
  assert.equal((await runMiddleware(validator, {
    params: { deviceId: 'invalid' },
    body: { status: 'active' },
  }))?.code, 'VALIDATION_ERROR')
})

test('mutation routes require JSON content type', () => {
  const requireJson = getRoute('/', 'post')[3]
  let error
  requireJson({ is: () => false }, {}, (value) => { error = value })
  assert.equal(error?.code, 'UNSUPPORTED_MEDIA_TYPE')
  requireJson({ is: () => true }, {}, (value) => { error = value })
  assert.equal(error, undefined)
})
