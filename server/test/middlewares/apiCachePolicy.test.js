import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { setApiNoStore } from '../../src/middlewares/apiCachePolicy.js'
import { AppError } from '../../src/utils/AppError.js'
import { errorMiddleware } from '../../src/middlewares/errorMiddleware.js'

const moduleMockingAvailable = typeof mock.module === 'function'

if (moduleMockingAvailable) {
  mock.module(new URL('../../src/services/authService.js', import.meta.url).href, {
    exports: {
      async hashPassword() {},
      authService: {
        async validateSession() {
          return { user_id: '00000000-0000-4000-8000-000000000001', role_code: 'invalid-role' }
        },
      },
    },
  })
}

const { default: app } = await import('../../src/app.js')
const { requireSession } = await import('../../src/middlewares/requireSession.js')
const { createAuthorize } = await import('../../src/middlewares/authorize.js')
const { validateRequest } = await import('../../src/middlewares/validateRequest.js')
const { createSessionToken, SESSION_COOKIE_NAME } = await import('../../src/utils/authentication.js')

function createResponse() {
  return {
    headers: {},
    statusCode: undefined,
    body: undefined,
    headersSent: false,
    setHeader(name, value) { this.headers[name] = value },
    status(statusCode) { this.statusCode = statusCode; return this },
    json(body) { this.body = body; return this },
  }
}

function runError(error, path) {
  const response = createResponse()
  setApiNoStore({ path }, response, () => {})
  errorMiddleware(error, { method: 'GET', path }, response, assert.fail)
  assert.equal(response.headers['Cache-Control'], 'no-store')
  return response
}

function runMiddleware(middleware, request, response) {
  return new Promise((resolve) => middleware(request, response, resolve))
}

test('registers no-store for every API response before body parsing', () => {
  const stack = app.router.stack
  const requestContextIndex = stack.findIndex(
    (layer) => layer.name === 'attachRequestContext',
  )
  const cachePolicyIndex = stack.findIndex(
    (layer) => layer.handle === setApiNoStore,
  )
  const jsonParserIndex = stack.findIndex((layer) => layer.name === 'jsonParser')
  assert.equal(requestContextIndex, 0)
  assert.equal(cachePolicyIndex, 1)
  assert.ok(jsonParserIndex > cachePolicyIndex)

  const requestContextLayer = stack[requestContextIndex]
  const layer = stack[cachePolicyIndex]
  for (const path of [
    '/api/v1/auth/login',
    '/api/v1/auth/session',
    '/api/v1/users',
    '/api/v1/audit-logs',
    '/api/v1/health',
    '/api/v1/sites/detail',
  ]) {
    assert.ok(requestContextLayer.matchers.some((matcher) => matcher(path)))
    assert.ok(layer.matchers.some((matcher) => matcher(path)))
    const response = createResponse()
    layer.handle({ path }, response, () => {})
    assert.equal(response.headers['Cache-Control'], 'no-store')
    assert.equal(response.headers.Pragma, 'no-cache')
  }
  for (const unrelatedPath of ['/api/v10/health', '/health']) {
    assert.equal(requestContextLayer.matchers.some((matcher) => matcher(unrelatedPath)), false)
    assert.equal(layer.matchers.some((matcher) => matcher(unrelatedPath)), false)
  }
})

test('preserves no-store through parser, authentication, authorization, validation, not-found, and unexpected errors', async () => {
  const missingSessionResponse = createResponse()
  setApiNoStore({ path: '/api/v1/sites' }, missingSessionResponse, () => {})
  let authenticationError
  await requireSession({ headers: {} }, missingSessionResponse, (error) => {
    authenticationError = error
  })
  const unauthenticated = createResponse()
  unauthenticated.headers = missingSessionResponse.headers
  errorMiddleware(authenticationError, { method: 'GET', path: '/api/v1/sites' },
    unauthenticated, assert.fail)
  assert.equal(unauthenticated.statusCode, 401)
  assert.equal(unauthenticated.headers['Cache-Control'], 'no-store')
  assert.equal(unauthenticated.headers.Pragma, 'no-cache')

  const forbiddenResponse = createResponse()
  setApiNoStore({ path: '/api/v1/sites' }, forbiddenResponse, () => {})
  const token = createSessionToken()
  const request = {
    headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
  }
  await requireSession(request, forbiddenResponse, (error) => assert.equal(error, undefined))
  const authorize = createAuthorize('sites', 'read')
  let authorizationError
  authorize(request, forbiddenResponse, (error) => { authorizationError = error })
  const forbidden = createResponse()
  forbidden.headers = forbiddenResponse.headers
  errorMiddleware(authorizationError, { method: 'GET', path: '/api/v1/sites' },
    forbidden, assert.fail)
  assert.equal(forbidden.statusCode, 403)
  assert.equal(forbidden.headers['Cache-Control'], 'no-store')
  assert.equal(forbidden.headers.Pragma, 'no-cache')

  const validationResponse = createResponse()
  setApiNoStore({ path: '/api/v1/sites' }, validationResponse, () => {})
  let validationError
  await runMiddleware(validateRequest({
    query: () => ({
      value: undefined,
      issues: [{ field: 'unsupported', message: 'Unsupported query parameter' }],
    }),
  }), { query: { unsupported: 'true' } }, validationResponse).then((error) => {
    validationError = error
  })
  const invalidRequest = createResponse()
  invalidRequest.headers = validationResponse.headers
  errorMiddleware(validationError, { method: 'GET', path: '/api/v1/sites' },
    invalidRequest, assert.fail)
  assert.equal(invalidRequest.statusCode, 422)
  assert.equal(invalidRequest.headers['Cache-Control'], 'no-store')
  assert.equal(invalidRequest.headers.Pragma, 'no-cache')

  const notFound = runError(new AppError('Site was not found', {
    statusCode: 404,
    code: 'SITE_NOT_FOUND',
  }), '/api/v1/sites/00000000-0000-4000-8000-000000000001')
  assert.equal(notFound.statusCode, 404)

  const unexpected = runError(new Error('secret database detail'), '/api/v1/sites')
  assert.equal(unexpected.statusCode, 500)
  assert.equal(unexpected.headers['Cache-Control'], 'no-store')
  assert.equal(unexpected.headers.Pragma, 'no-cache')
  assert.doesNotMatch(JSON.stringify(unexpected.body), /secret database detail/)
})

test('does not set API cache policy outside the versioned API prefix', () => {
  assert.equal(
    app.router.stack[0].matchers.some((matcher) => matcher('/health')),
    false,
  )
})
