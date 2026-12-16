import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuthController } from '../../src/controllers/authController.js'
import { errorMiddleware } from '../../src/middlewares/errorMiddleware.js'
import { createRequireCsrf, createRequireSameOrigin } from '../../src/middlewares/requireCsrf.js'
import * as sessionMiddleware from '../../src/middlewares/requireSession.js'
import {
  createCsrfToken,
  createSessionToken,
  SESSION_COOKIE_NAME,
} from '../../src/utils/authentication.js'
import { logPasswordVerificationError } from '../../src/utils/logger.js'

function createResponse() {
  return {
    headers: {},
    statusCode: undefined,
    body: undefined,
    ended: false,
    setHeader(name, value) {
      this.headers[name] = value
    },
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    },
    end() {
      this.ended = true
    },
  }
}

test('exposes no Actor Context or injectable Session middleware factory', () => {
  assert.equal('createTrustedAuthContext' in sessionMiddleware, false)
  assert.equal('createRequireSession' in sessionMiddleware, false)
  assert.equal(typeof sessionMiddleware.isTrustedAuthContext, 'function')
  assert.equal(typeof sessionMiddleware.requireSession, 'function')
})

test('fails closed when origin configuration is absent and rejects other origins', () => {
  for (const [publicOrigin, origin, expected] of [
    [null, 'https://app.example.test', 'AUTH_ORIGIN_UNAVAILABLE'],
    ['https://app.example.test', 'https://evil.example.test', 'INVALID_ORIGIN'],
  ]) {
    const middleware = createRequireSameOrigin({ publicOrigin })
    let error
    middleware({ get: () => origin }, {}, (received) => {
      error = received
    })
    assert.equal(error.code, expected)
  }
})

test('requires session-bound CSRF proof and exact configured origin', () => {
  const token = createSessionToken()
  const middleware = createRequireCsrf({ publicOrigin: 'https://app.example.test' })
  const request = {
    headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
    get(name) {
      if (name === 'origin') return 'https://app.example.test'
      if (name === 'x-csrf-token') return createCsrfToken(token)
      return undefined
    },
  }
  let error
  middleware(request, {}, (received) => {
    error = received
  })
  assert.equal(error, undefined)

  const missingProof = {
    ...request,
    get(name) {
      return name === 'origin' ? 'https://app.example.test' : undefined
    },
  }
  middleware(missingProof, {}, (received) => {
    error = received
  })
  assert.equal(error.code, 'CSRF_INVALID')
})

test('login response places the bearer token only in the secure cookie, never JSON', async () => {
  const token = createSessionToken()
  const controller = createAuthController({
    async login() {
      return { userId: 'user-id', token }
    },
  })
  const response = createResponse()

  await controller.login({ validated: { body: { email: 'person@example.test' } } }, response, assert.fail)

  assert.equal(response.statusCode, 204)
  assert.equal(response.body, undefined)
  assert.match(response.headers['Set-Cookie'], new RegExp(`${SESSION_COOKIE_NAME}=${token}`))
  assert.equal(JSON.stringify(response.body ?? {}).includes(token), false)
  assert.equal(response.headers['Cache-Control'], 'no-store')
})

test('Session response maps only the trusted Role and returns exactly User ID and Role', () => {
  const controller = createAuthController()
  const userId = '00000000-0000-4000-8000-000000000001'
  const roleMappings = [
    ['admin', 'Admin'],
    ['network-engineer', 'Network Engineer'],
    ['viewer', 'Viewer'],
  ]

  for (const [roleCode, role] of roleMappings) {
    const response = createResponse()
    controller.getSession({
      auth: Object.freeze({ userId, role: roleCode }),
      body: { userId: '00000000-0000-4000-8000-000000000099', role: 'viewer' },
      query: { userId: '00000000-0000-4000-8000-000000000098', role: 'viewer' },
      headers: { 'x-user-id': '00000000-0000-4000-8000-000000000097', 'x-role': 'viewer' },
    }, response, assert.fail)

    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.body, { userId, role })
    assert.equal(Object.keys(response.body).length, 2)
    assert.equal(response.headers['Cache-Control'], 'no-store')
    assert.equal(response.headers.Pragma, 'no-cache')
    assert.doesNotMatch(JSON.stringify(response.body), /token|cookie|password|credential|csrf/i)
  }
})

test('Session response fails closed for unsupported or missing Role without disclosure', () => {
  const controller = createAuthController()

  for (const auth of [
    Object.freeze({ userId: '00000000-0000-4000-8000-000000000001', role: 'unexpected-secret-role' }),
    Object.freeze({ userId: '00000000-0000-4000-8000-000000000001' }),
  ]) {
    const response = createResponse()
    let forwardedError
    controller.getSession({ auth }, response, (error) => { forwardedError = error })

    assert.equal(response.statusCode, undefined)
    assert.equal(response.headers['Cache-Control'], 'no-store')
    assert.equal(forwardedError?.statusCode, 500)
    assert.equal(forwardedError?.code, 'INTERNAL_ERROR')
    assert.equal(forwardedError?.message, 'An unexpected error occurred')

    const previousEnvironment = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    try {
      errorMiddleware(
        forwardedError,
        { method: 'GET', path: '/api/v1/auth/session' },
        response,
        assert.fail,
      )
    } finally {
      if (previousEnvironment === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = previousEnvironment
    }

    assert.equal(response.statusCode, 500)
    assert.deepEqual(response.body, {
      status: 'error',
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
      },
    })
    assert.doesNotMatch(JSON.stringify(response.body), /unexpected-secret-role|stack|database/i)
  }
})

test('CSRF endpoint returns a proof, while logout clears the secure cookie', async () => {
  const token = createSessionToken()
  const controller = createAuthController({
    async logout(value) {
      assert.equal(value, token)
    },
  })
  const csrfResponse = createResponse()
  controller.getCsrfToken({
    headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
  }, csrfResponse)
  assert.deepEqual(csrfResponse.body, { csrfToken: createCsrfToken(token) })

  const logoutResponse = createResponse()
  await controller.logout({
    headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
  }, logoutResponse, assert.fail)
  assert.equal(logoutResponse.statusCode, 204)
  assert.match(logoutResponse.headers['Set-Cookie'], /Max-Age=0/)
})

test('invalid, expired, missing, and malformed logout tokens remain non-disclosing', async () => {
  const token = createSessionToken()
  let logoutCalls = 0
  const controller = createAuthController({
    async logout() {
      logoutCalls += 1
      return false
    },
  })

  for (const cookie of [
    `${SESSION_COOKIE_NAME}=${token}`,
    `${SESSION_COOKIE_NAME}=malformed`,
    undefined,
  ]) {
    const response = createResponse()
    await controller.logout({
      headers: cookie ? { cookie } : {},
      body: { userId: 'attacker-user' },
      query: { userId: 'attacker-user' },
      get(name) {
        return name.toLowerCase() === 'x-user-id' ? 'attacker-user' : undefined
      },
    }, response, assert.fail)

    assert.equal(response.statusCode, 204)
    assert.equal(response.body, undefined)
    assert.match(response.headers['Set-Cookie'], /Max-Age=0/)
    assert.equal(response.headers['Cache-Control'], 'no-store')
  }

  assert.equal(logoutCalls, 1)
})

test('password verification logging excludes error messages and secret values', () => {
  const originalError = console.error
  let logged
  console.error = (value) => {
    logged = value
  }

  try {
    logPasswordVerificationError(new Error('password=plain token=raw credential=secret'))
  } finally {
    console.error = originalError
  }

  assert.match(logged, /password_verification_failed/)
  assert.doesNotMatch(logged, /plain|raw|secret/)
})
