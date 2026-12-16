import assert from 'node:assert/strict'
import { request as httpRequest, createServer } from 'node:http'
import { connect as connectSocket } from 'node:net'
import { mock, test } from 'node:test'
import { hasMatchedLoginPostRoute } from '../../src/utils/loginRouteMatch.js'

const moduleMockingAvailable = typeof mock.module === 'function'
const loginCalls = []
const loginTestOrigin = 'https://login.example.test'
const mockAuthService = {
  async hashPassword() {},
  async login(body) {
    loginCalls.push(body)
    return { token: createSessionToken() }
  },
  async logout() {},
}

if (moduleMockingAvailable) {
  mock.module(new URL('../../src/services/authService.js', import.meta.url).href, {
    exports: {
      authService: mockAuthService,
      hashPassword: mockAuthService.hashPassword,
    },
  })
}

const originalAppOrigin = process.env.APP_ORIGIN
process.env.APP_ORIGIN = loginTestOrigin
const [
  { default: app },
  { default: authRoutes },
  csrfMiddleware,
  sessionMiddleware,
  { errorMiddleware },
  authentication,
] = await Promise.all([
  import('../../src/app.js'),
  import('../../src/routes/authRoutes.js'),
  import('../../src/middlewares/requireCsrf.js'),
  import('../../src/middlewares/requireSession.js'),
  import('../../src/middlewares/errorMiddleware.js'),
  import('../../src/utils/authentication.js'),
])
if (originalAppOrigin === undefined) delete process.env.APP_ORIGIN
else process.env.APP_ORIGIN = originalAppOrigin

const {
  createCsrfToken,
  createSessionToken,
  SESSION_COOKIE_NAME,
} = authentication
const {
  createRequireLogoutCsrf,
  requireCsrf,
  requireLogoutCsrf,
  requireSameOrigin,
} = csrfMiddleware
const { requireSession } = sessionMiddleware

const loginOriginRouterLayer = app.router.stack.find((layer) =>
  layer.handle !== authRoutes
  && layer.handle.stack?.some((routeLayer) => routeLayer.route?.path === '/login'),
)
assert.ok(loginOriginRouterLayer)
const loginOriginRouteLayer = loginOriginRouterLayer.handle.stack.find(
  (layer) => layer.route?.path === '/login',
)
assert.ok(loginOriginRouteLayer)
let sameOriginCalls = 0
const sameOriginGuard = loginOriginRouteLayer.route.stack[0].handle
loginOriginRouteLayer.route.stack[0].handle = function observeSameOrigin(request, response, next) {
  sameOriginCalls += 1
  sameOriginGuard(request, response, next)
}

function createResponse() {
  return {
    headers: {},
    headersSent: false,
    statusCode: undefined,
    body: undefined,
    setHeader(name, value) {
      this.headers[name] = value
    },
    status(code) {
      this.statusCode = code
      return this
    },
    end() {
      this.ended = true
    },
    json(body) {
      this.body = body
      return this
    },
  }
}

function getLogoutHandlers() {
  return getRouteHandlers('/logout')
}

function getRouteHandlers(path) {
  const routeLayer = authRoutes.stack.find((layer) => layer.route?.path === path)
  assert.ok(routeLayer)
  return routeLayer.route.stack.map((layer) => layer.handle)
}

async function runHandlers(handlers, request, response) {
  for (const handler of handlers) {
    let nextCalled = false
    let nextError
    await handler(request, response, (error) => {
      nextCalled = true
      nextError = error
    })
    if (nextError) return nextError
    if (!nextCalled) break
  }
  return null
}

function makeRequest(cookie, csrfProof, origin = loginTestOrigin) {
  const headers = {}
  if (cookie !== undefined) headers.cookie = cookie
  return {
    headers,
    get(name) {
      if (name === 'origin') return origin
      if (name === 'x-csrf-token') return csrfProof
      return undefined
    },
  }
}

function withQuietLogger(callback) {
  const originalError = console.error
  console.error = () => {}
  try {
    callback()
  } finally {
    console.error = originalError
  }
}

const requestObservations = new Map()
const preParserObserver = (request, _response, next) => {
  const requestId = request.headers['x-test-request-id']
  if (requestId) {
    requestObservations.set(requestId, {
      contentLength: request.headers['content-length'],
      transferEncoding: request.headers['transfer-encoding'],
      contentType: request.headers['content-type'],
      loginPostRouteMatched: hasMatchedLoginPostRoute(request),
    })
  }
  next()
}
app.use(preParserObserver)
const preParserObserverLayer = app.router.stack.pop()
const jsonParserIndex = app.router.stack.findIndex((layer) => layer.handle.name === 'jsonParser')
assert.ok(jsonParserIndex >= 0)
app.router.stack.splice(jsonParserIndex, 0, preParserObserverLayer)

const postParserObserver = (request, _response, next) => {
  const observation = requestObservations.get(request.headers['x-test-request-id'])
  if (observation) observation.body = request.body
  next()
}
app.use(postParserObserver)
const postParserObserverLayer = app.router.stack.pop()
const authRouterIndex = app.router.stack.findIndex((layer) =>
  layer.handle === authRoutes,
)
assert.ok(authRouterIndex >= 0)
app.router.stack.splice(authRouterIndex, 0, postParserObserverLayer)

async function withLoginHttpServer(callback) {
  const server = createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    return await callback(server, requestObservations)
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
    })
  }
}

let nextRequestId = 0

function sendLoginRequest(server, observations, {
  contentType,
  origin = loginTestOrigin,
  cookie,
  body,
  zeroLength = false,
  extraHeaders = {},
  method = 'POST',
  path = '/api/v1/auth/login',
}) {
  const requestId = `login-test-${++nextRequestId}`
  const headers = {
    'x-test-request-id': requestId,
    ...extraHeaders,
  }
  if (origin !== null) headers.origin = origin
  if (contentType !== undefined) headers['content-type'] = contentType
  if (cookie !== undefined) headers.cookie = cookie
  let payload
  if (body !== undefined) {
    payload = Buffer.from(body)
    headers['content-length'] = String(payload.length)
  } else if (zeroLength) {
    headers['content-length'] = '0'
  }

  return new Promise((resolve, reject) => {
    const request = httpRequest({
      host: '127.0.0.1',
      port: server.address().port,
      method,
      path,
      headers,
    }, (response) => {
      const chunks = []
      response.on('data', (chunk) => chunks.push(chunk))
      response.on('end', () => {
        const responseBody = Buffer.concat(chunks).toString()
        resolve({
          statusCode: response.statusCode,
          headers: response.headers,
          body: responseBody ? JSON.parse(responseBody) : undefined,
          observation: observations.get(requestId),
        })
      })
    })
    request.once('error', reject)
    request.end(payload)
  })
}

function sendUnframedJsonRequest(server, observations, origin = loginTestOrigin) {
  const requestId = `login-test-${++nextRequestId}`
  const headers = [
    'POST /api/v1/auth/login HTTP/1.1',
    `Host: 127.0.0.1:${server.address().port}`,
    'Content-Type: application/json',
    `X-Test-Request-Id: ${requestId}`,
    'Connection: close',
  ]
  if (origin !== null) headers.splice(2, 0, `Origin: ${origin}`)
  const rawRequest = [
    ...headers,
    '',
    '',
  ].join('\r\n')

  return new Promise((resolve, reject) => {
    const socket = connectSocket(server.address().port, '127.0.0.1')
    const chunks = []
    socket.on('data', (chunk) => chunks.push(chunk))
    socket.once('error', reject)
    socket.setTimeout(3000, () => {
      const observation = observations.get(requestId)
      socket.destroy()
      reject(new Error(`Unframed Login request timed out: ${JSON.stringify(observation)}`))
    })
    socket.once('connect', () => socket.write(rawRequest))
    socket.once('end', () => {
      socket.destroy()
      try {
        const rawResponse = Buffer.concat(chunks).toString()
        const separator = rawResponse.indexOf('\r\n\r\n')
        assert.notEqual(
          separator,
          -1,
          JSON.stringify({ rawResponse, observation: observations.get(requestId) }),
        )
        const responseHeaders = rawResponse.slice(0, separator).split('\r\n')
        const statusCode = Number(responseHeaders[0].split(' ')[1])
        resolve({
          statusCode,
          body: JSON.parse(rawResponse.slice(separator + 4)),
          observation: observations.get(requestId),
        })
      } catch (error) {
        reject(error)
      }
    })
  })
}

test('Login accepts JSON media types and preserves the successful Login response', {
  skip: !moduleMockingAvailable,
}, async () => {
  loginCalls.length = 0
  await withLoginHttpServer(async (server, observations) => {
    const acceptedLoginPaths = [
      '/api/v1/auth/login',
      '/api/v1/auth/login/',
      '/API/V1/AUTH/LOGIN',
      '/API/V1/AUTH/LOGIN/',
      '/api/v1/auth/login?probe=1',
    ]
    for (const path of acceptedLoginPaths) {
      for (const contentType of [
      'application/json',
      'application/json; charset=utf-8',
      'Application/JSON ; charset=UTF-8',
      ' \tAPPLICATION/JSON \t; \tCHARSET \t= \t"Utf-8" \t',
      ]) {
        sameOriginCalls = 0
        const response = await sendLoginRequest(server, observations, {
          path,
          contentType,
          body: JSON.stringify({ email: 'person@example.test', password: 'valid-password' }),
        })
        assert.equal(response.statusCode, 204, path)
        assert.equal(response.body, undefined)
        assert.equal(response.headers['cache-control'], 'no-store')
        assert.match(response.headers['set-cookie'][0], new RegExp(`^${SESSION_COOKIE_NAME}=`))
        assert.equal(response.observation.loginPostRouteMatched, true)
        assert.equal(sameOriginCalls, 1)
      }
    }
  })
  assert.equal(loginCalls.length, 20)
  assert.ok(loginCalls.every((body) =>
    body.email === 'person@example.test' && body.password === 'valid-password'))
})

test('Login rejects missing and unsupported Content-Type before validation or controller', async () => {
  loginCalls.length = 0
  await withLoginHttpServer(async (server, observations) => {
    for (const contentType of [
      undefined,
      'text/plain',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=example',
      'application/xml',
      'application/json; bad',
      'application/json; charset=',
      'application/json; charset=utf-8; charset=utf-8',
      'application/json; charset=utf-8; CHARSET=utf-8',
      'application/json; charset=utf-8; charset=ascii',
      'application/json; charset=ascii; charset=utf-8',
      'application/json; profile=example',
      'application/json; charset=utf-16',
    ]) {
      const response = await sendLoginRequest(server, observations, {
        contentType,
        body: '{}',
      })
      assert.equal(response.statusCode, 415, contentType)
      assert.equal(response.body.status, 'error')
      assert.equal(response.body.error.code, 'UNSUPPORTED_MEDIA_TYPE')
      assert.equal(response.body.error.message, 'Login requests must use application/json')
      assert.ok(
        Object.keys(response.body.error).every((key) =>
          ['code', 'message', 'debug'].includes(key)),
      )
    }
  })
  assert.deepEqual(loginCalls, [])
})

test('unsupported parser charset is normalized to 415 only for Login', async () => {
  loginCalls.length = 0
  await withLoginHttpServer(async (server, observations) => {
    const response = await sendLoginRequest(server, observations, {
      contentType: 'application/json; charset=iso-8859-1',
      body: '{"email":"person@example.test","password":"valid-password"}',
    })
    assert.equal(response.statusCode, 415)
    assert.equal(response.body.status, 'error')
    assert.equal(response.body.error.code, 'UNSUPPORTED_MEDIA_TYPE')
    assert.equal(response.body.error.message, 'Login requests must use application/json')
  })
  assert.deepEqual(loginCalls, [])
})

test('Login rejects invalid and missing Origin before parser and Content-Type errors', async () => {
  loginCalls.length = 0
  await withLoginHttpServer(async (server, observations) => {
    const acceptedLoginPaths = [
      '/api/v1/auth/login',
      '/api/v1/auth/login/',
      '/API/V1/AUTH/LOGIN',
      '/API/V1/AUTH/LOGIN/',
      '/api/v1/auth/login?probe=1',
    ]

    const parserCases = [
      { contentType: 'application/json', body: '{"email":' },
      { contentType: 'application/json; charset=iso-8859-1', body: '{}' },
      { contentType: 'text/plain', body: '{}' },
      { contentType: 'application/json; bad', body: '{}' },
      { contentType: 'application/json', zeroLength: true },
    ]
    for (const path of acceptedLoginPaths) {
      for (const origin of ['https://other.example.test', null]) {
        for (const parserCase of parserCases) {
          sameOriginCalls = 0
          const response = await sendLoginRequest(server, observations, {
            path,
            origin,
            ...parserCase,
          })
          assert.equal(response.statusCode, 403, `${path} ${origin} ${parserCase.contentType}`)
          assert.equal(response.body.status, 'error')
          assert.equal(response.body.error.code, 'INVALID_ORIGIN')
          assert.equal(response.observation, undefined)
          assert.equal(sameOriginCalls, 1)
        }
      }
    }
  })
  assert.deepEqual(loginCalls, [])
})

test('Login parser and validation errors retain their status for valid Origin', async () => {
  loginCalls.length = 0
  await withLoginHttpServer(async (server, observations) => {
    const acceptedLoginPaths = [
      '/api/v1/auth/login',
      '/api/v1/auth/login/',
      '/API/V1/AUTH/LOGIN',
      '/API/V1/AUTH/LOGIN/',
      '/api/v1/auth/login?probe=1',
    ]
    const cases = [
      { contentType: 'application/json', body: '{"email":', statusCode: 400, code: 'INVALID_JSON' },
      { contentType: 'application/json; charset=iso-8859-1', body: '{}', statusCode: 415, code: 'UNSUPPORTED_MEDIA_TYPE' },
      { contentType: 'text/plain', body: '{}', statusCode: 415, code: 'UNSUPPORTED_MEDIA_TYPE' },
      { contentType: 'application/json; bad', body: '{}', statusCode: 415, code: 'UNSUPPORTED_MEDIA_TYPE' },
      { contentType: 'application/json', zeroLength: true, statusCode: 422, code: 'VALIDATION_ERROR' },
    ]

    for (const path of acceptedLoginPaths) {
      for (const request of cases) {
        sameOriginCalls = 0
        const response = await sendLoginRequest(server, observations, { path, ...request })
        assert.equal(response.statusCode, request.statusCode, path)
        assert.equal(response.body.status, 'error')
        assert.equal(response.body.error.code, request.code)
        assert.equal(response.observation.loginPostRouteMatched, true)
        assert.equal(sameOriginCalls, 1)
      }
    }
  })
  assert.deepEqual(loginCalls, [])
})

test('pre-parser Origin guard does not run for other paths or HTTP methods', async () => {
  loginCalls.length = 0
  await withLoginHttpServer(async (server, observations) => {
    for (const request of [
      { path: '/api/v1/users' },
      { path: '/api/v1/auth/login/other' },
      { path: '/api/v1/auth/loginX' },
      { path: '/api/v1/auth/login', method: 'GET' },
      { path: '/api/v1/auth/logout' },
    ]) {
      sameOriginCalls = 0
      const response = await sendLoginRequest(server, observations, {
        ...request,
        origin: 'https://other.example.test',
        contentType: 'application/json',
        body: '{"email":',
      })
      assert.equal(response.statusCode, 400, request.path)
      assert.equal(response.body.error.code, 'INVALID_JSON')
      assert.equal(sameOriginCalls, 0)
    }

    sameOriginCalls = 0
    const unsupportedCharset = await sendLoginRequest(server, observations, {
      path: '/api/v1/users?loginPostRouteMatched=true',
      origin: 'https://other.example.test',
      contentType: 'application/json; charset=iso-8859-1',
      body: '{}',
      extraHeaders: { 'x-login-post-route-matched': 'true' },
    })
    assert.equal(unsupportedCharset.statusCode, 500)
    assert.equal(unsupportedCharset.body.error.code, 'INTERNAL_ERROR')
    assert.equal(sameOriginCalls, 0)
    assert.equal(unsupportedCharset.observation.loginPostRouteMatched, false)

    for (const request of [
      { path: '/api/v1/auth/loginX', method: 'POST' },
      { path: '/api/v1/auth/login', method: 'GET' },
    ]) {
      const variantCharset = await sendLoginRequest(server, observations, {
        ...request,
        origin: 'https://other.example.test',
        contentType: 'application/json; charset=iso-8859-1',
        body: '{}',
      })
      assert.equal(variantCharset.statusCode, 500)
      assert.equal(variantCharset.body.error.code, 'INTERNAL_ERROR')
      assert.equal(variantCharset.observation.loginPostRouteMatched, false)
      assert.equal(sameOriginCalls, 0)
    }

    sameOriginCalls = 0
    const logoutWithSession = await sendLoginRequest(server, observations, {
      path: '/api/v1/auth/logout',
      origin: 'https://other.example.test',
      contentType: 'application/json',
      cookie: `${SESSION_COOKIE_NAME}=${createSessionToken()}`,
      body: '{}',
    })
    assert.equal(logoutWithSession.statusCode, 403)
    assert.equal(logoutWithSession.body.error.code, 'INVALID_ORIGIN')
    assert.equal(sameOriginCalls, 0)
  })
  assert.deepEqual(loginCalls, [])
})

test('empty JSON requests without framing and with zero length reach Login validation', async () => {
  loginCalls.length = 0
  await withLoginHttpServer(async (server, observations) => {
    const unframed = await sendUnframedJsonRequest(server, observations)
    assert.equal(unframed.observation.contentLength, undefined)
    assert.equal(unframed.observation.transferEncoding, undefined)
    assert.equal(unframed.observation.body, undefined)
    assert.equal(unframed.statusCode, 422)
    assert.equal(unframed.body.status, 'error')
    assert.equal(unframed.body.error.code, 'VALIDATION_ERROR')

    const zeroLength = await sendLoginRequest(server, observations, {
      contentType: 'application/json',
      zeroLength: true,
    })
    assert.equal(zeroLength.observation.contentLength, '0')
    assert.equal(zeroLength.observation.transferEncoding, undefined)
    assert.deepEqual(zeroLength.observation.body, {})
    assert.equal(zeroLength.statusCode, 422)
    assert.equal(zeroLength.body.status, 'error')
    assert.equal(zeroLength.body.error.code, 'VALIDATION_ERROR')
  })
  assert.deepEqual(loginCalls, [])
})

test('malformed JSON remains a parser-level 400 INVALID_JSON error', async () => {
  loginCalls.length = 0
  await withLoginHttpServer(async (server, observations) => {
    const response = await sendLoginRequest(server, observations, {
      contentType: 'application/json',
      body: '{"email":',
    })
    assert.equal(response.statusCode, 400)
    assert.equal(response.body.status, 'error')
    assert.equal(response.body.error.code, 'INVALID_JSON')
    assert.equal(response.observation.body, undefined)
  })
  assert.deepEqual(loginCalls, [])
})

test('actual Logout route clears missing and malformed Session cookies non-disclosively', async () => {
  const handlers = getLogoutHandlers()

  for (const cookie of [
    undefined,
    `${SESSION_COOKIE_NAME}=not-a-valid-token`,
    `${SESSION_COOKIE_NAME}=`,
    `${SESSION_COOKIE_NAME}=not-a-valid-token; ${SESSION_COOKIE_NAME}=also-invalid`,
  ]) {
    const response = createResponse()
    const error = await runHandlers(handlers, makeRequest(cookie, undefined, undefined), response)

    assert.equal(error, null)
    assert.equal(response.statusCode, 204)
    assert.equal(response.body, undefined)
    assert.equal(response.headers['Cache-Control'], 'no-store')
    assert.match(
      response.headers['Set-Cookie'],
      new RegExp(`^${SESSION_COOKIE_NAME}=; Path=/; Expires=.*; Max-Age=0; Secure; HttpOnly; SameSite=Lax$`),
    )
  }
})

test('actual Logout route does not bypass CSRF for a syntactically valid Session token', async () => {
  const [logoutCsrf] = getLogoutHandlers()
  const token = createSessionToken()
  const response = createResponse()
  let error

  logoutCsrf(makeRequest(`${SESSION_COOKIE_NAME}=${token}`, undefined), response, (received) => {
    error = received
  })

  assert.ok(error)
  assert.notEqual(error.code, undefined)
  assert.equal(response.statusCode, undefined)
})

test('other authentication routes retain their existing middleware', () => {
  const jsonParser = app.router.stack.find((layer) => layer.handle.name === 'jsonParser')
  assert.ok(jsonParser)
  assert.ok(app.router.stack.indexOf(loginOriginRouterLayer) < app.router.stack.indexOf(jsonParser))
  assert.equal(loginOriginRouterLayer.handle.stack.length, 1)
  assert.equal(loginOriginRouteLayer.route.path, '/login')
  const loginHandlers = getRouteHandlers('/login')
  assert.equal(loginHandlers.length, 3)
  assert.equal(loginHandlers.some((handler) => handler === requireSameOrigin), false)
  assert.equal(loginHandlers[0].name, 'requireLoginJson')
  assert.equal(loginHandlers[2].name, 'login')
  assert.equal(getRouteHandlers('/csrf')[0], requireSession)
  const sessionHandlers = getRouteHandlers('/session')
  assert.equal(sessionHandlers.length, 2)
  assert.equal(sessionHandlers[0], requireSession)
  assert.equal(sessionHandlers[1].name, 'getSession')
  assert.equal(getLogoutHandlers()[0], requireLogoutCsrf)
})

test('session management routes require authentication, CSRF, JSON, empty payloads, and strict identifiers', () => {
  const listHandlers = getRouteHandlers('/sessions')
  assert.equal(listHandlers[0], requireSession)
  assert.equal(listHandlers.at(-1).name, 'listSessions')

  const revokeOthersHandlers = getRouteHandlers('/sessions/revoke-others')
  assert.equal(revokeOthersHandlers[0], requireSession)
  assert.equal(revokeOthersHandlers[1], requireCsrf)
  assert.equal(revokeOthersHandlers[2].name, 'requireJson')
  assert.equal(revokeOthersHandlers[3].name, 'requireEmptyJsonObject')
  assert.equal(revokeOthersHandlers.at(-1).name, 'revokeOtherSessions')

  const revokeOneHandlers = getRouteHandlers('/sessions/:sessionId/revoke')
  assert.equal(revokeOneHandlers[0], requireSession)
  assert.equal(revokeOneHandlers[1], requireCsrf)
  assert.equal(revokeOneHandlers[2].name, 'requireJson')
  assert.equal(revokeOneHandlers[3].name, 'requireEmptyJsonObject')
  assert.equal(revokeOneHandlers.at(-1).name, 'revokeOtherSession')

  let receivedError
  revokeOneHandlers[2]({ is: () => false }, {}, (error) => { receivedError = error })
  assert.equal(receivedError?.code, 'UNSUPPORTED_MEDIA_TYPE')

  receivedError = undefined
  revokeOneHandlers[3]({ body: { sessionId: 'not-allowed' } }, {}, (error) => {
    receivedError = error
  })
  assert.equal(receivedError?.code, 'VALIDATION_ERROR')

  receivedError = undefined
  revokeOneHandlers[4]({
    params: { sessionId: 'not-a-uuid' },
    query: {},
  }, {}, (error) => { receivedError = error })
  assert.equal(receivedError?.code, 'VALIDATION_ERROR')

  receivedError = undefined
  revokeOneHandlers[4]({
    params: { sessionId: '00000000-0000-4000-8000-000000000001' },
    query: { extra: 'unsupported' },
  }, {}, (error) => { receivedError = error })
  assert.equal(receivedError?.code, 'VALIDATION_ERROR')
})

test('Logout CSRF gate requires valid proof for valid-format tokens and permits no-token cleanup', () => {
  const publicOrigin = 'https://app.example.test'
  const middleware = createRequireLogoutCsrf({ publicOrigin })
  const token = createSessionToken()
  let error
  let continued = false

  middleware(makeRequest(`${SESSION_COOKIE_NAME}=${token}`, undefined, publicOrigin), {}, (received) => {
    error = received
    continued = !received
  })
  assert.equal(error.code, 'CSRF_INVALID')
  assert.equal(continued, false)

  middleware(
    makeRequest(
      `${SESSION_COOKIE_NAME}=${token}`,
      createCsrfToken(token),
      publicOrigin,
    ),
    {},
    (received) => {
      error = received
      continued = !received
    },
  )
  assert.equal(error, undefined)
  assert.equal(continued, true)

  for (const cookie of [undefined, `${SESSION_COOKIE_NAME}=malformed`]) {
    continued = false
    middleware(makeRequest(cookie, undefined, undefined), {}, (received) => {
      error = received
      continued = !received
    })
    assert.equal(error, undefined)
    assert.equal(continued, true)
  }
})
