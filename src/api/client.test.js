import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import {
  ApiError,
  apiClient,
  clearCsrfToken,
  createApiClient,
  normalizeApiError,
  setCsrfToken,
  setUnauthorizedHandler,
} from './client.js'
import { authApi } from './auth.js'

test('uses the same-origin API base URL and sends browser credentials', () => {
  assert.equal(apiClient.defaults.baseURL, '/api/v1')
  assert.equal(apiClient.defaults.withCredentials, true)
  assert.match(apiClient.defaults.headers.common.Accept, /application\/json/)
})

test('allows an explicit base URL for isolated client instances', () => {
  const client = createApiClient({ baseURL: 'http://127.0.0.1:3000/api/v1' })

  assert.equal(client.defaults.baseURL, 'http://127.0.0.1:3000/api/v1')
  assert.equal(client.defaults.withCredentials, true)
  assert.match(client.defaults.headers.common.Accept, /application\/json/)
})

test('returns response bodies and normalizes adapter failures through interceptors', async () => {
  const client = createApiClient({ baseURL: '/api/v1' })
  client.defaults.adapter = async (config) => ({
    data: { status: 'ok' },
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
    request: {},
  })

  assert.deepEqual(await client.get('/health'), { status: 'ok' })

  setCsrfToken('csrf-proof')
  client.defaults.adapter = async (config) => {
    const error = new Error('raw adapter error')
    error.response = {
      status: 422,
      data: { error: { code: 'VALIDATION_ERROR', message: 'Invalid input' } },
      config,
    }
    throw error
  }

  await assert.rejects(client.post('/example'), (error) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 422)
    assert.equal(error.code, 'VALIDATION_ERROR')
    assert.equal(error.message, 'Invalid input')
    return true
  })
  clearCsrfToken()
})

test('normalizes API validation responses without losing structured issues', () => {
  const normalized = normalizeApiError({
    response: {
      status: 422,
      data: {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: { issues: [{ source: 'body', field: 'name', message: 'Required' }] },
        },
      },
    },
  })

  assert.ok(normalized instanceof ApiError)
  assert.equal(normalized.status, 422)
  assert.equal(normalized.code, 'VALIDATION_ERROR')
  assert.deepEqual(normalized.details.issues, [
    { source: 'body', field: 'name', message: 'Required' },
  ])
})

test('preserves Retry-After response headers in normalized API errors', () => {
  const normalized = normalizeApiError({
    response: {
      status: 429,
      headers: { 'retry-after': '45' },
      data: { error: { code: 'RATE_LIMITED', message: 'Too many requests.' } },
    },
  })
  const axiosHeaders = normalizeApiError({
    response: {
      status: 429,
      headers: { get: (name) => name === 'retry-after' ? '12' : undefined },
      data: { error: { code: 'RATE_LIMITED' } },
    },
  })

  assert.equal(normalized.retryAfter, '45')
  assert.equal(axiosHeaders.retryAfter, '12')
})

test('uses safe fallback messages for network and malformed API failures', () => {
  const networkError = normalizeApiError(new AxiosError('secret URL and credentials'))
  const responseError = normalizeApiError({ response: { status: 503, data: {} } })

  assert.equal(networkError.message, 'Unable to reach the API.')
  assert.equal(networkError.status, null)
  assert.equal(responseError.message, 'The API request failed.')
  assert.equal(responseError.status, 503)
  assert.doesNotMatch(networkError.message, /secret|credentials/i)
})

test('injects the in-memory CSRF proof into mutations but not Login', async () => {
  const client = createApiClient()
  const requests = []
  client.defaults.adapter = async (config) => {
    requests.push(config)
    return { data: undefined, status: 204, statusText: 'No Content', headers: {}, config }
  }
  setCsrfToken('csrf-proof')

  await client.post('/auth/logout')
  await client.post('/auth/login', { email: 'person@example.test', password: 'not logged' })

  assert.equal(requests[0].headers.get('X-CSRF-Token'), 'csrf-proof')
  assert.equal(requests[1].headers.get('X-CSRF-Token'), undefined)
  clearCsrfToken()
})

test('session management API uses authenticated paths and CSRF-protected empty mutations', async () => {
  const originalAdapter = apiClient.defaults.adapter
  const requests = []
  apiClient.defaults.adapter = async (config) => {
    requests.push(config)
    return {
      data: { sessions: [] },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }
  }
  setCsrfToken('session-management-proof')
  const sessionId = '00000000-0000-4000-8000-000000000001'

  try {
    await authApi.listSessions()
    await authApi.revokeSession(sessionId)
    await authApi.revokeOtherSessions()
  } finally {
    apiClient.defaults.adapter = originalAdapter
    clearCsrfToken()
  }

  assert.deepEqual(requests.map(({ method, url }) => [method, url]), [
    ['get', '/auth/sessions'],
    ['post', `/auth/sessions/${sessionId}/revoke`],
    ['post', '/auth/sessions/revoke-others'],
  ])
  for (const request of requests.slice(1)) {
    assert.equal(request.headers.get('X-CSRF-Token'), 'session-management-proof')
    assert.equal(request.data, '{}')
  }
})

test('rejects mutations without CSRF proof and does not retry failed mutations', async () => {
  const client = createApiClient()
  let adapterCalls = 0
  client.defaults.adapter = async (config) => {
    adapterCalls += 1
    throw Object.assign(new Error('private adapter detail'), {
      config,
      response: {
        status: 503,
        data: {},
        config,
      },
    })
  }
  clearCsrfToken()
  await assert.rejects(client.post('/users'), (error) => {
    assert.equal(error.code, 'CSRF_TOKEN_UNAVAILABLE')
    return true
  })

  setCsrfToken('csrf-proof')
  await assert.rejects(client.post('/users'), (error) => {
    assert.equal(error.status, 503)
    assert.doesNotMatch(error.message, /private adapter detail/)
    return true
  })
  assert.equal(adapterCalls, 1)
  clearCsrfToken()
})

test('clears CSRF state and notifies the auth store on 401 but not 403', async () => {
  const client = createApiClient()
  let notifications = 0
  setUnauthorizedHandler(() => { notifications += 1 })
  const statusAdapter = (status) => async (config) => {
    throw Object.assign(new Error('request failed'), {
      config,
      response: { status, data: {}, config },
    })
  }

  setCsrfToken('csrf-proof')
  client.defaults.adapter = statusAdapter(403)
  await assert.rejects(client.get('/auth/session'))
  assert.equal(notifications, 0)

  client.defaults.adapter = statusAdapter(401)
  await assert.rejects(client.get('/sites'))
  assert.equal(notifications, 1)

  await assert.rejects(client.get('/auth/session', {
    authStoreOwnsUnauthorized: true,
  }))
  assert.equal(notifications, 1)

  client.defaults.adapter = async (config) => {
    throw Object.assign(new Error('invalid credentials'), {
      config,
      response: { status: 401, data: {}, config },
    })
  }
  await assert.rejects(client.post('/auth/login', { email: 'person@example.test', password: 'secret' }))
  assert.equal(notifications, 1)

  setUnauthorizedHandler(() => {})
})

test('Auth Store-owned Session and CSRF 401s bypass global invalidation through authApi', async () => {
  const previousAdapter = apiClient.defaults.adapter
  let notifications = 0
  const requestPolicies = []
  setUnauthorizedHandler(() => { notifications += 1 })
  apiClient.defaults.adapter = async (config) => {
    requestPolicies.push({
      url: config.url,
      authStoreOwnsUnauthorized: config.authStoreOwnsUnauthorized,
    })
    throw Object.assign(new Error('session expired'), {
      config,
      response: {
        status: 401,
        data: { error: { code: 'AUTHENTICATION_REQUIRED', message: 'Session expired' } },
        config,
      },
    })
  }

  try {
    await assert.rejects(authApi.getSession(), (error) => {
      assert.equal(error.status, 401)
      assert.equal(error.code, 'AUTHENTICATION_REQUIRED')
      return true
    })
    await assert.rejects(authApi.getCsrfToken(), (error) => {
      assert.equal(error.status, 401)
      assert.equal(error.code, 'AUTHENTICATION_REQUIRED')
      return true
    })
    assert.equal(notifications, 0)
    assert.deepEqual(requestPolicies, [
      { url: '/auth/session', authStoreOwnsUnauthorized: true },
      { url: '/auth/csrf', authStoreOwnsUnauthorized: true },
    ])

    await assert.rejects(apiClient.get('/sites'), { status: 401 })
    assert.equal(notifications, 1)
    assert.equal(requestPolicies[2].authStoreOwnsUnauthorized, undefined)
  } finally {
    apiClient.defaults.adapter = previousAdapter
    setUnauthorizedHandler(() => {})
  }
})
