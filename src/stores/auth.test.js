import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia } from 'pinia'
import { authApi } from '../api/auth.js'
import {
  ApiError,
  apiClient,
  clearCsrfToken,
} from '../api/client.js'
import { getLoginErrorMessage, submitLogin } from '../components/public/loginFlow.js'
import { createAuthStoreDefinition } from './auth.js'

function createTestApi(overrides = {}) {
  const calls = []
  return {
    calls,
    csrfToken: null,
    unauthorizedHandler: null,
    async login(credentials) {
      calls.push(['login', credentials])
    },
    async getSession() {
      calls.push(['session'])
      return { userId: '00000000-0000-4000-8000-000000000123', role: 'Viewer' }
    },
    async getCsrfToken() {
      calls.push(['csrf'])
      return { csrfToken: 'csrf-in-memory' }
    },
    async logout() {
      calls.push(['logout'])
    },
    setCsrfToken(token) {
      this.csrfToken = token
    },
    clearCsrfToken() {
      this.csrfToken = null
    },
    setUnauthorizedHandler(handler) {
      this.unauthorizedHandler = handler
    },
    ...overrides,
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function createStore(api = createTestApi()) {
  const useStore = createAuthStoreDefinition(api)
  return { auth: useStore(createPinia()), api }
}

function createStoreWithActualCsrf(overrides = {}) {
  const api = createTestApi({
    ...overrides,
    getCsrfToken: authApi.getCsrfToken,
    setCsrfToken: authApi.setCsrfToken,
    clearCsrfToken: authApi.clearCsrfToken,
    setUnauthorizedHandler: authApi.setUnauthorizedHandler,
  })
  return createStore(api)
}

async function assertActualCsrfToken(expected) {
  if (expected === null) {
    await assert.rejects(apiClient.post('/auth/race-probe'), {
      code: 'CSRF_TOKEN_UNAVAILABLE',
    })
    return
  }

  let token
  const previousAdapter = apiClient.defaults.adapter
  apiClient.defaults.adapter = async (config) => {
    token = config.headers.get('X-CSRF-Token')
    return { data: undefined, status: 204, statusText: 'No Content', headers: {}, config }
  }
  try {
    await apiClient.post('/auth/race-probe', {})
    assert.equal(token, expected)
  } finally {
    apiClient.defaults.adapter = previousAdapter
  }
}

function unauthorizedAdapter(config) {
  return Promise.reject(Object.assign(new Error('private auth response detail'), {
    config,
    response: {
      status: 401,
      data: {
        error: {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication is required',
        },
      },
      config,
    },
  }))
}

test('restores a server session, then fetches CSRF and maps authoritative roles', async () => {
  const api = createTestApi({
    async getSession() {
      this.calls.push(['session'])
      return { userId: '00000000-0000-4000-8000-000000000123', role: 'Network Engineer' }
    },
  })
  const { auth } = createStore(api)

  await auth.initialize()

  assert.equal(auth.status, 'authenticated')
  assert.deepEqual(auth.user, {
    userId: '00000000-0000-4000-8000-000000000123',
    role: 'network-engineer',
  })
  assert.equal(auth.capabilities.canDelete, false)
  assert.deepEqual(api.calls, [['session'], ['csrf']])
  assert.equal(api.csrfToken, 'csrf-in-memory')
  assert.equal('csrfToken' in auth.$state, false)
})

test('shares one in-flight session initialization request', async () => {
  const sessionResponse = deferred()
  let sessionCalls = 0
  const api = createTestApi({
    getSession() {
      sessionCalls += 1
      return sessionResponse.promise
    },
  })
  const { auth } = createStore(api)

  const first = auth.initialize()
  const second = auth.initialize()
  assert.equal(first instanceof Promise, true)
  assert.equal(second instanceof Promise, true)
  await Promise.resolve()
  assert.equal(sessionCalls, 1)
  sessionResponse.resolve({ userId: '00000000-0000-4000-8000-000000000123', role: 'Admin' })
  await first
  assert.equal(auth.status, 'authenticated')
  assert.equal(auth.user.userId, '00000000-0000-4000-8000-000000000123')
  assert.equal(auth.role, 'admin')
  assert.equal(api.csrfToken, 'csrf-in-memory')
})

test('treats a 401 session response as anonymous and other initialization failures as errors', async () => {
  const unauthorizedApi = createTestApi({
    async getSession() {
      throw new ApiError('not authenticated', { status: 401, code: 'AUTHENTICATION_REQUIRED' })
    },
  })
  const { auth: anonymous } = createStore(unauthorizedApi)
  await anonymous.initialize()
  assert.equal(anonymous.status, 'anonymous')
  assert.equal(anonymous.isAuthenticated, false)
  assert.equal(anonymous.user, null)
  assert.equal(anonymous.role, null)
  assert.equal(unauthorizedApi.csrfToken, null)

  const unavailableApi = createTestApi({
    async getSession() {
      throw new ApiError('sensitive backend details', { status: null, code: 'API_ERROR' })
    },
  })
  const { auth: unavailable } = createStore(unavailableApi)
  await unavailable.initialize()
  assert.equal(unavailable.status, 'error')
  assert.deepEqual(unavailable.error, { status: null, code: 'API_ERROR' })
  assert.equal('message' in unavailable.error, false)
})

test('logs in through Login, Session, and CSRF without storing credentials', async () => {
  const { auth, api } = createStore(createTestApi({
    async getSession() {
      this.calls.push(['session'])
      return { userId: '00000000-0000-4000-8000-000000000001', role: 'Admin' }
    },
  }))
  const credentials = { email: 'admin@example.test', password: 'password-only-in-call' }

  await auth.login(credentials)

  assert.equal(auth.status, 'authenticated')
  assert.deepEqual(auth.user, {
    userId: '00000000-0000-4000-8000-000000000001',
    role: 'admin',
  })
  assert.deepEqual(api.calls, [
    ['login', credentials],
    ['session'],
    ['csrf'],
  ])
  assert.equal('password' in auth.$state, false)
  assert.equal('csrfToken' in auth.$state, false)
})

test('clears session and CSRF state after logout or a later 401', async () => {
  const { auth, api } = createStore()
  await auth.login({ email: 'viewer@example.test', password: 'not persisted' })
  await auth.logout()
  assert.equal(auth.status, 'anonymous')
  assert.equal(auth.user, null)
  assert.equal(api.csrfToken, null)

  await auth.login({ email: 'viewer@example.test', password: 'not persisted' })
  api.unauthorizedHandler()
  assert.equal(auth.status, 'anonymous')
  assert.equal(auth.user, null)
  assert.equal(api.csrfToken, null)
})

test('preserves an authenticated session after a non-401 logout failure', async () => {
  const api = createTestApi({
    async logout() {
      throw new ApiError('forbidden', { status: 403, code: 'CSRF_INVALID' })
    },
  })
  const { auth } = createStore(api)
  await auth.login({ email: 'viewer@example.test', password: 'not persisted' })

  await assert.rejects(auth.logout(), { status: 403, code: 'CSRF_INVALID' })
  assert.equal(auth.status, 'authenticated')
  assert.equal(auth.isAuthenticated, true)
  assert.deepEqual(auth.user, {
    userId: '00000000-0000-4000-8000-000000000123',
    role: 'viewer',
  })
  assert.equal(auth.role, 'viewer')
  assert.equal(api.csrfToken, 'csrf-in-memory')
  assert.deepEqual(auth.error, { status: 403, code: 'CSRF_INVALID' })
})

test('keeps failed Login anonymous and exposes no demo authentication action', async () => {
  const api = createTestApi({
    async login() {
      throw new ApiError('Invalid email or password', {
        status: 401,
        code: 'INVALID_CREDENTIALS',
      })
    },
  })
  const { auth } = createStore(api)

  await assert.rejects(auth.login({ email: 'user@example.test', password: 'wrong' }), {
    status: 401,
    code: 'INVALID_CREDENTIALS',
  })
  assert.equal(auth.status, 'anonymous')
  assert.equal(auth.isAuthenticated, false)
  assert.equal(typeof auth.loginAsDemoViewer, 'undefined')
  assert.equal(api.csrfToken, null)
})

test('preserves only Retry-After metadata needed for localized rate-limit feedback', async () => {
  const api = createTestApi({
    async login() {
      throw new ApiError('private limiter diagnostic', {
        status: 429,
        code: 'RATE_LIMITED',
        details: { internal: 'must not reach UI state' },
        retryAfter: '30',
      })
    },
  })
  const { auth } = createStore(api)

  await assert.rejects(auth.login({ email: 'user@example.test', password: 'not persisted' }), {
    status: 429,
    code: 'RATE_LIMITED',
  })

  assert.deepEqual(auth.error, {
    status: 429,
    code: 'RATE_LIMITED',
    retryAfter: '30',
  })
  assert.equal(JSON.stringify(auth.error).includes('private limiter diagnostic'), false)
  assert.equal(JSON.stringify(auth.error).includes('internal'), false)
})

test('rejects unknown server roles and keeps Viewer capabilities read-only', async () => {
  const invalidApi = createTestApi({
    async getSession() {
      return { userId: '00000000-0000-4000-8000-000000000123', role: 'Root' }
    },
  })
  const { auth: invalid } = createStore(invalidApi)
  await invalid.initialize()
  assert.equal(invalid.status, 'error')
  assert.equal(invalid.user, null)
  assert.equal(invalid.role, null)
  assert.equal(invalidApi.csrfToken, null)
  assert.equal(invalid.error.code, 'INVALID_SESSION_RESPONSE')

  const { auth: viewer } = createStore()
  await viewer.login({ email: 'viewer@example.test', password: 'not persisted' })
  assert.deepEqual(viewer.capabilities, {
    canRead: true,
    canCreate: false,
    canEdit: false,
    canDelete: false,
    canManageUsers: false,
  })
})

test('does not restore a pending initialization after Logout', async () => {
  const sessionResponse = deferred()
  const api = createTestApi({
    getSession() {
      return sessionResponse.promise
    },
  })
  const { auth } = createStore(api)

  const pendingInitialization = auth.initialize()
  await Promise.resolve()
  await auth.logout()
  sessionResponse.resolve({
    userId: '00000000-0000-4000-8000-000000000001',
    role: 'Admin',
  })
  await pendingInitialization

  assert.equal(auth.status, 'anonymous')
  assert.equal(auth.user, null)
  assert.equal(auth.role, null)
  assert.equal(api.csrfToken, null)
})

test('does not restore a pending initialization after a 401 invalidates auth', async () => {
  const sessionResponse = deferred()
  const api = createTestApi({
    getSession() {
      return sessionResponse.promise
    },
  })
  const { auth } = createStore(api)

  const pendingInitialization = auth.initialize()
  await Promise.resolve()
  api.unauthorizedHandler()
  sessionResponse.resolve({
    userId: '00000000-0000-4000-8000-000000000001',
    role: 'Admin',
  })
  await pendingInitialization

  assert.equal(auth.status, 'anonymous')
  assert.equal(auth.user, null)
  assert.equal(auth.role, null)
  assert.equal(api.csrfToken, null)
})

test('does not let a pending initialization overwrite a newer successful Login', async () => {
  const oldSessionResponse = deferred()
  let sessionCalls = 0
  const api = createTestApi({
    getSession() {
      sessionCalls += 1
      if (sessionCalls === 1) return oldSessionResponse.promise
      return Promise.resolve({
        userId: '00000000-0000-4000-8000-000000000002',
        role: 'Network Engineer',
      })
    },
  })
  const { auth } = createStore(api)

  const pendingInitialization = auth.initialize()
  await Promise.resolve()
  await auth.login({ email: 'engineer@example.test', password: 'not persisted' })
  oldSessionResponse.resolve({
    userId: '00000000-0000-4000-8000-000000000001',
    role: 'Admin',
  })
  await pendingInitialization

  assert.equal(auth.status, 'authenticated')
  assert.equal(auth.user.userId, '00000000-0000-4000-8000-000000000002')
  assert.equal(auth.role, 'network-engineer')
  assert.equal(api.csrfToken, 'csrf-in-memory')
})

test('does not let a stale initialization 401 invalidate a newer Login', async () => {
  const oldSessionResponse = deferred()
  let sessionCalls = 0
  const api = createTestApi({
    getSession() {
      sessionCalls += 1
      if (sessionCalls === 1) return oldSessionResponse.promise
      return Promise.resolve({
        userId: '00000000-0000-4000-8000-000000000002',
        role: 'Network Engineer',
      })
    },
    getCsrfToken() {
      return Promise.resolve({ csrfToken: 'new-login-csrf' })
    },
  })
  const { auth } = createStore(api)

  const pendingInitialization = auth.initialize()
  await Promise.resolve()
  await auth.login({ email: 'newer@example.test', password: 'not persisted' })
  oldSessionResponse.reject(new ApiError('expired', {
    status: 401,
    code: 'AUTHENTICATION_REQUIRED',
  }))
  await pendingInitialization

  assert.equal(auth.status, 'authenticated')
  assert.equal(auth.user.userId, '00000000-0000-4000-8000-000000000002')
  assert.equal(auth.role, 'network-engineer')
  assert.equal(auth.error, null)
  assert.equal(api.csrfToken, 'new-login-csrf')
})

test('does not let a stale initialization CSRF 401 modify a newer Login', async () => {
  const csrfResponse = deferred()
  let signalOldCsrf
  const oldCsrfRequested = new Promise((resolve) => { signalOldCsrf = resolve })
  const previousAdapter = apiClient.defaults.adapter
  let sessionCalls = 0
  let csrfCalls = 0
  let oldCsrfConfig
  clearCsrfToken()
  apiClient.defaults.adapter = async (config) => {
    csrfCalls += 1
    if (csrfCalls === 1) {
      oldCsrfConfig = config
      signalOldCsrf()
      return csrfResponse.promise
    }
    return {
      data: { csrfToken: 'new-login-csrf' },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }
  }
  const { auth } = createStoreWithActualCsrf({
    getSession() {
      sessionCalls += 1
      return Promise.resolve(sessionCalls === 1
        ? { userId: '00000000-0000-4000-8000-000000000001', role: 'Admin' }
        : { userId: '00000000-0000-4000-8000-000000000002', role: 'Viewer' })
    },
  })

  try {
    const pendingInitialization = auth.initialize()
    await oldCsrfRequested
    await auth.login({ email: 'newer@example.test', password: 'not persisted' })
    csrfResponse.reject(Object.assign(new Error('old CSRF expired'), {
      config: oldCsrfConfig,
      response: {
        status: 401,
        data: { error: { code: 'AUTHENTICATION_REQUIRED' } },
        config: oldCsrfConfig,
      },
    }))
    await pendingInitialization

    assert.equal(auth.status, 'authenticated')
    assert.equal(auth.user.userId, '00000000-0000-4000-8000-000000000002')
    assert.equal(auth.role, 'viewer')
    assert.equal(auth.error, null)
    await assertActualCsrfToken('new-login-csrf')
  } finally {
    apiClient.defaults.adapter = previousAdapter
    clearCsrfToken()
    authApi.setUnauthorizedHandler(() => {})
  }
})

test('does not let a stale Login CSRF 401 modify a newer Login', async () => {
  const csrfResponse = deferred()
  let signalOldCsrf
  const oldCsrfRequested = new Promise((resolve) => { signalOldCsrf = resolve })
  const previousAdapter = apiClient.defaults.adapter
  let sessionCalls = 0
  let csrfCalls = 0
  let oldCsrfConfig
  clearCsrfToken()
  apiClient.defaults.adapter = async (config) => {
    csrfCalls += 1
    if (csrfCalls === 1) {
      oldCsrfConfig = config
      signalOldCsrf()
      return csrfResponse.promise
    }
    return {
      data: { csrfToken: 'new-login-csrf' },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }
  }
  const { auth } = createStoreWithActualCsrf({
    getSession() {
      sessionCalls += 1
      return Promise.resolve(sessionCalls === 1
        ? { userId: '00000000-0000-4000-8000-000000000001', role: 'Admin' }
        : { userId: '00000000-0000-4000-8000-000000000002', role: 'Network Engineer' })
    },
  })

  try {
    const olderLogin = auth.login({
      email: 'older@example.test',
      password: 'not persisted',
    })
    await oldCsrfRequested
    await auth.login({
      email: 'newer@example.test',
      password: 'not persisted',
    })
    csrfResponse.reject(Object.assign(new Error('old CSRF expired'), {
      config: oldCsrfConfig,
      response: {
        status: 401,
        data: { error: { code: 'AUTHENTICATION_REQUIRED' } },
        config: oldCsrfConfig,
      },
    }))
    assert.equal(await olderLogin, false)

    assert.equal(auth.status, 'authenticated')
    assert.equal(auth.user.userId, '00000000-0000-4000-8000-000000000002')
    assert.equal(auth.role, 'network-engineer')
    assert.equal(auth.error, null)
    await assertActualCsrfToken('new-login-csrf')
  } finally {
    apiClient.defaults.adapter = previousAdapter
    clearCsrfToken()
    authApi.setUnauthorizedHandler(() => {})
  }
})

test('handles a current initialization CSRF 401 as anonymous without an error', async () => {
  const previousAdapter = apiClient.defaults.adapter
  clearCsrfToken()
  apiClient.defaults.adapter = unauthorizedAdapter
  const { auth } = createStoreWithActualCsrf()

  try {
    await auth.initialize()

    assert.equal(auth.status, 'anonymous')
    assert.equal(auth.user, null)
    assert.equal(auth.role, null)
    assert.equal(auth.error, null)
    await assertActualCsrfToken(null)
  } finally {
    apiClient.defaults.adapter = previousAdapter
    clearCsrfToken()
    authApi.setUnauthorizedHandler(() => {})
  }
})

test('handles a current Login CSRF 401 with a safe error and no navigation', async () => {
  const previousAdapter = apiClient.defaults.adapter
  const navigation = []
  clearCsrfToken()
  apiClient.defaults.adapter = unauthorizedAdapter
  const { auth } = createStoreWithActualCsrf()
  const router = {
    async replace(destination) {
      navigation.push(destination)
    },
  }

  try {
    await assert.rejects(submitLogin({
      auth,
      credentials: { email: 'user@example.test', password: 'not persisted' },
      redirect: '/app/sites',
      router,
      onAuthenticated() {
        assert.fail('Failed Login must not invoke the authenticated callback')
      },
    }), { status: 401, code: 'AUTHENTICATION_REQUIRED' })

    assert.equal(auth.status, 'anonymous')
    assert.equal(auth.user, null)
    assert.equal(auth.role, null)
    assert.deepEqual(auth.error, {
      status: 401,
      code: 'AUTHENTICATION_REQUIRED',
    })
    assert.equal(
      getLoginErrorMessage(auth.error, (key) => key),
      'login.errors.session',
    )
    await assertActualCsrfToken(null)
    assert.deepEqual(navigation, [])
  } finally {
    apiClient.defaults.adapter = previousAdapter
    clearCsrfToken()
    authApi.setUnauthorizedHandler(() => {})
  }
})

test('does not install a stale CSRF response after Logout', async () => {
  const csrfResponse = deferred()
  let signalCsrfRequest
  const csrfRequested = new Promise((resolve) => { signalCsrfRequest = resolve })
  const api = createTestApi({
    async getSession() {
      return {
        userId: '00000000-0000-4000-8000-000000000001',
        role: 'Admin',
      }
    },
    getCsrfToken() {
      signalCsrfRequest()
      return csrfResponse.promise
    },
  })
  const { auth } = createStore(api)

  const pendingInitialization = auth.initialize()
  await csrfRequested
  await auth.logout()
  csrfResponse.resolve({ csrfToken: 'stale-csrf-token' })
  await pendingInitialization

  assert.equal(auth.status, 'anonymous')
  assert.equal(auth.user, null)
  assert.equal(auth.role, null)
  assert.equal(api.csrfToken, null)
})

test('does not continue a pending Login after a newer Logout', async () => {
  const loginResponse = deferred()
  let sessionCalls = 0
  const api = createTestApi({
    login() {
      return loginResponse.promise
    },
    getSession() {
      sessionCalls += 1
      return Promise.resolve({
        userId: '00000000-0000-4000-8000-000000000001',
        role: 'Admin',
      })
    },
  })
  const { auth } = createStore(api)

  const pendingLogin = auth.login({
    email: 'admin@example.test',
    password: 'not persisted',
  })
  await Promise.resolve()
  await auth.logout()
  loginResponse.resolve()
  assert.equal(await pendingLogin, false)

  assert.equal(sessionCalls, 0)
  assert.equal(auth.status, 'anonymous')
  assert.equal(auth.user, null)
  assert.equal(auth.role, null)
  assert.equal(api.csrfToken, null)
})

test('keeps the newer Login when an older Login session response resolves later', async () => {
  const oldSessionResponse = deferred()
  let signalOldSession
  const oldSessionRequested = new Promise((resolve) => { signalOldSession = resolve })
  let sessionCalls = 0
  let csrfCalls = 0
  const api = createTestApi({
    getSession() {
      sessionCalls += 1
      if (sessionCalls === 1) {
        signalOldSession()
        return oldSessionResponse.promise
      }
      return Promise.resolve({
        userId: '00000000-0000-4000-8000-000000000002',
        role: 'Network Engineer',
      })
    },
    getCsrfToken() {
      csrfCalls += 1
      return Promise.resolve({ csrfToken: `csrf-${csrfCalls}` })
    },
  })
  const { auth } = createStore(api)

  const olderLogin = auth.login({
    email: 'older@example.test',
    password: 'not persisted',
  })
  await oldSessionRequested
  await auth.login({
    email: 'newer@example.test',
    password: 'not persisted',
  })
  oldSessionResponse.reject(new ApiError('expired', {
    status: 401,
    code: 'AUTHENTICATION_REQUIRED',
  }))
  assert.equal(await olderLogin, false)

  assert.equal(auth.status, 'authenticated')
  assert.equal(auth.user.userId, '00000000-0000-4000-8000-000000000002')
  assert.equal(auth.role, 'network-engineer')
  assert.equal(api.csrfToken, 'csrf-1')
  assert.equal(auth.error, null)
})

test('shows a safe Login failure when session validation returns 401', async () => {
  const navigation = []
  const api = createTestApi({
    async getSession() {
      throw new ApiError('private session failure detail', {
        status: 401,
        code: 'AUTHENTICATION_REQUIRED',
      })
    },
  })
  const { auth } = createStore(api)
  const router = {
    async replace(destination) {
      navigation.push(destination)
    },
  }

  await assert.rejects(submitLogin({
    auth,
    credentials: { email: 'user@example.test', password: 'not persisted' },
    redirect: '/app/sites',
    router,
    onAuthenticated() {
      assert.fail('A failed Login must not run the authenticated callback')
    },
  }), { status: 401, code: 'AUTHENTICATION_REQUIRED' })

  const message = getLoginErrorMessage(auth.error, (key) => (
    key === 'login.errors.session' ? 'Please sign in again.' : key
  ))
  assert.equal(auth.status, 'anonymous')
  assert.equal(auth.user, null)
  assert.equal(auth.role, null)
  assert.equal(api.csrfToken, null)
  assert.deepEqual(api.calls, [[
    'login',
    { email: 'user@example.test', password: 'not persisted' },
  ]])
  assert.deepEqual(auth.error, {
    status: 401,
    code: 'AUTHENTICATION_REQUIRED',
  })
  assert.equal(message, 'Please sign in again.')
  assert.doesNotMatch(message, /private session failure detail/)
  assert.deepEqual(navigation, [])
})

test('rejects empty or malformed backend user IDs without setting CSRF state', async (context) => {
  for (const userId of [
    '',
    'not-a-uuid',
    '00000000-0000-4000-8000-00000000000z',
    '00000000-0000-4000-8000-000000000123\n',
  ]) {
    await context.test(`rejects userId ${JSON.stringify(userId)}`, async () => {
      const api = createTestApi({
        async getSession() {
          return { userId, role: 'Viewer' }
        },
      })
      const { auth } = createStore(api)

      await auth.initialize()

      assert.equal(auth.status, 'error')
      assert.equal(auth.user, null)
      assert.equal(auth.role, null)
      assert.equal(api.csrfToken, null)
      assert.equal(auth.error.code, 'INVALID_SESSION_RESPONSE')
    })
  }
})
