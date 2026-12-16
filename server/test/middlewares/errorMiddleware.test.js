import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { AppError, ValidationError } from '../../src/utils/AppError.js'
import { errorMiddleware } from '../../src/middlewares/errorMiddleware.js'
import { markLoginPostRoute } from '../../src/utils/loginRouteMatch.js'

const errorMiddlewareUrl = pathToFileURL(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/middlewares/errorMiddleware.js'),
).href
const isolatedErrorCheck = `
  const { errorMiddleware } = await import(process.argv[1])
  console.error = () => {}

  const response = {
    headersSent: false,
    statusCode: undefined,
    body: undefined,
    status(statusCode) {
      this.statusCode = statusCode
      return this
    },
    json(body) {
      this.body = body
      return this
    },
  }

  errorMiddleware(
    new Error('secret=must-not-be-returned'),
    { method: 'GET', path: '/api/v1/example' },
    response,
    () => { throw new Error('Unexpected error forwarding') },
  )

  console.log(JSON.stringify({ statusCode: response.statusCode, body: response.body }))
`

function runIsolatedErrorCheck(environment) {
  const workingDirectory = mkdtempSync(path.join(os.tmpdir(), 'obk-error-middleware-'))
  const childEnvironment = {}

  for (const key of ['PATH', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP']) {
    if (process.env[key] !== undefined) childEnvironment[key] = process.env[key]
  }
  childEnvironment.AUTH_RATE_LIMIT_HMAC_KEY = 'ab'.repeat(32)
  Object.assign(childEnvironment, environment)

  try {
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', isolatedErrorCheck, errorMiddlewareUrl],
      {
        cwd: workingDirectory,
        env: childEnvironment,
        encoding: 'utf8',
        timeout: 10_000,
        windowsHide: true,
      },
    )

    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout.trim())
  } finally {
    rmSync(workingDirectory, { recursive: true, force: true })
  }
}

function createResponse() {
  return {
    headersSent: false,
    headers: {},
    statusCode: undefined,
    body: undefined,
    setHeader(name, value) {
      this.headers[name] = value
    },
    status(statusCode) {
      this.statusCode = statusCode
      return this
    },
    json(body) {
      this.body = body
      return this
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

test('returns login rate-limit retry information in an HTTP header only', () => {
  const response = createResponse()

  withQuietLogger(() => {
    errorMiddleware(
      new AppError('Invalid email or password', {
        statusCode: 429,
        code: 'LOGIN_RATE_LIMITED',
        retryAfterSeconds: 8,
      }),
      { method: 'POST', path: '/api/v1/auth/login' },
      response,
      assert.fail,
    )
  })

  assert.equal(response.statusCode, 429)
  assert.equal(response.headers['Retry-After'], '8')
  assert.deepEqual(response.body.error, {
    code: 'LOGIN_RATE_LIMITED',
    message: 'Invalid email or password',
  })
})

test('serializes application and validation errors consistently', () => {
  const request = { method: 'POST', path: '/api/v1/example' }
  const appResponse = createResponse()
  const validationResponse = createResponse()

  withQuietLogger(() => {
    errorMiddleware(
      new AppError('Resource conflict', { statusCode: 409, code: 'CONFLICT' }),
      request,
      appResponse,
      assert.fail,
    )
    errorMiddleware(
      new ValidationError([{ source: 'body', field: 'name', message: 'Required' }]),
      request,
      validationResponse,
      assert.fail,
    )
  })

  assert.equal(appResponse.statusCode, 409)
  assert.deepEqual(appResponse.body.error, {
    code: 'CONFLICT',
    message: 'Resource conflict',
  })
  assert.equal(validationResponse.statusCode, 422)
  assert.deepEqual(validationResponse.body.error.details.issues, [
    { source: 'body', field: 'name', message: 'Required' },
  ])
})

for (const [name, environment] of [
  ['explicit NODE_ENV production', { NODE_ENV: 'production' }],
  ['VERCEL_ENV production fallback', { VERCEL_ENV: 'production' }],
  ['VERCEL production fallback', { VERCEL: '1' }],
]) {
  test(`omits debug details for ${name}`, () => {
    const result = runIsolatedErrorCheck(environment)

    assert.equal(result.statusCode, 500)
    assert.deepEqual(result.body, {
      status: 'error',
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
      },
    })
    assert.doesNotMatch(JSON.stringify(result.body), /secret|stack|debug|database|connection/i)
  })
}

test('preserves safe error-type diagnostics in explicit development mode', () => {
  const result = runIsolatedErrorCheck({ NODE_ENV: 'development' })

  assert.equal(result.statusCode, 500)
  assert.deepEqual(result.body, {
    status: 'error',
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
      debug: { errorType: 'Error' },
    },
  })
  assert.doesNotMatch(JSON.stringify(result.body), /secret|stack|database|connection/i)
})

test('preserves the development fallback when Vercel Production indicators are absent', () => {
  const result = runIsolatedErrorCheck({})

  assert.equal(result.statusCode, 500)
  assert.deepEqual(result.body.error, {
    code: 'INTERNAL_ERROR',
    message: 'An unexpected error occurred',
    debug: { errorType: 'Error' },
  })
  assert.doesNotMatch(JSON.stringify(result.body), /secret|stack|database|connection/i)
})

test('normalizes malformed JSON parser errors without exposing parser details', () => {
  const response = createResponse()

  withQuietLogger(() => {
    errorMiddleware(
      Object.assign(new SyntaxError('sensitive parser detail'), { type: 'entity.parse.failed' }),
      { method: 'POST', path: '/api/v1/example' },
      response,
      assert.fail,
    )
  })

  assert.equal(response.statusCode, 400)
  assert.equal(response.body.error.code, 'INVALID_JSON')
})

test('normalizes unsupported charset only for Login requests', () => {
  const loginResponse = createResponse()
  const malformedJsonResponse = createResponse()
  const unmarkedLoginResponse = createResponse()
  const otherRouteResponse = createResponse()
  const unsupportedCharset = Object.assign(new TypeError('unsupported charset'), {
    type: 'charset.unsupported',
  })
  const loginRequest = { method: 'POST', headers: { 'content-type': 'application/json' } }
  markLoginPostRoute(loginRequest, {}, assert.ifError)
  const malformedJsonRequest = {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
  }
  markLoginPostRoute(malformedJsonRequest, {}, assert.ifError)

  withQuietLogger(() => {
    errorMiddleware(
      unsupportedCharset,
      loginRequest,
      loginResponse,
      assert.fail,
    )
    errorMiddleware(
      Object.assign(new SyntaxError('invalid JSON'), { type: 'entity.parse.failed' }),
      malformedJsonRequest,
      malformedJsonResponse,
      assert.fail,
    )
    errorMiddleware(
      unsupportedCharset,
      { method: 'POST', path: '/api/v1/auth/login', headers: {} },
      unmarkedLoginResponse,
      assert.fail,
    )
    errorMiddleware(
      unsupportedCharset,
      { method: 'POST', path: '/api/v1/users', headers: {} },
      otherRouteResponse,
      assert.fail,
    )
  })

  assert.equal(loginResponse.statusCode, 415)
  assert.deepEqual(loginResponse.body.status, 'error')
  assert.equal(loginResponse.body.error.code, 'UNSUPPORTED_MEDIA_TYPE')
  assert.equal(malformedJsonResponse.statusCode, 400)
  assert.equal(malformedJsonResponse.body.error.code, 'INVALID_JSON')
  assert.equal(unmarkedLoginResponse.statusCode, 500)
  assert.equal(unmarkedLoginResponse.body.error.code, 'INTERNAL_ERROR')
  assert.equal(otherRouteResponse.statusCode, 500)
  assert.equal(otherRouteResponse.body.error.code, 'INTERNAL_ERROR')
})

test('forwards errors when response headers have already been sent', () => {
  const originalError = new Error('already streaming')
  const response = createResponse()
  response.headersSent = true
  let forwarded

  errorMiddleware(originalError, { method: 'GET', path: '/' }, response, (error) => {
    forwarded = error
  })

  assert.equal(forwarded, originalError)
  assert.equal(response.body, undefined)
})
