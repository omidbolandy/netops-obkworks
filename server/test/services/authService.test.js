import assert from 'node:assert/strict'
import argon2 from 'argon2'
import { mock, test } from 'node:test'
import { createDatabase } from '../../src/database/connection.js?test-harness'
import { digestSessionToken } from '../../src/utils/authentication.js'
import { createSessionToken, SESSION_COOKIE_NAME } from '../../src/utils/authentication.js'
import { createAuthorize } from '../../src/middlewares/authorize.js'
import { writeAuditEventBestEffort } from '../../src/services/auditWriter.js'

const userId = '00000000-0000-4000-8000-000000000001'
const sessionId = '00000000-0000-4000-8000-000000000002'
const otherSessionId = '00000000-0000-4000-8000-000000000003'
const goodPassword = 'correct horse battery staple'
const moduleMockingAvailable = typeof mock.module === 'function'
let middlewareSession = { id: sessionId, user_id: userId, role_code: 'admin' }
const middlewareClient = {
  async query(text) {
    if (text.includes('UPDATE user_sessions') && text.includes('RETURNING session.id')) {
      return { rows: middlewareSession ? [middlewareSession] : [] }
    }
    return { rows: [] }
  },
}

if (moduleMockingAvailable) {
  mock.module(new URL('../../src/database/connection.js', import.meta.url).href, {
    exports: {
      withIntegrityTransaction: (operation) => operation(middlewareClient),
      withReadOnlyTransaction: (operation) => operation(middlewareClient),
    },
  })
}

const {
  createAuthService: createAuthServiceWithDefaults,
  hashPassword,
} = await import('../../src/services/authService.js')
const { createAuthController } = await import('../../src/controllers/authController.js')
const sessionMiddleware = await import('../../src/middlewares/requireSession.js')
const { hasAuthenticatedSession, isTrustedAuthContext, requireSession } = sessionMiddleware
const TEST_RATE_LIMIT_HMAC_KEY = 'ab'.repeat(32)
const NEXT_RATE_LIMIT_HMAC_KEY = 'cd'.repeat(32)

function createAuthService(options = {}) {
  return createAuthServiceWithDefaults({
    rateLimitHmacKey: TEST_RATE_LIMIT_HMAC_KEY,
    ...options,
  })
}

async function establishAuthenticatedRequest(role = 'admin') {
  middlewareSession = { id: sessionId, user_id: userId, role_code: role }
  const request = {
    headers: { cookie: `${SESSION_COOKIE_NAME}=${createSessionToken()}` },
    body: { userId: '00000000-0000-4000-8000-000000000099' },
    query: { userId: '00000000-0000-4000-8000-000000000098' },
    auth: { userId: '00000000-0000-4000-8000-000000000097', role: 'admin' },
    get(name) {
      return name.toLowerCase() === 'x-user-id'
        ? '00000000-0000-4000-8000-000000000096'
        : undefined
    },
  }

  await requireSession(request, { setHeader() {} }, (error) => {
    assert.equal(error, undefined)
  })
  assert.equal(hasAuthenticatedSession(request), true)
  assert.equal(isTrustedAuthContext(request.auth), true)
  return request
}

async function createTrustedActorContext(role = 'admin') {
  return (await establishAuthenticatedRequest(role)).auth
}

function createFakeDatabase({
  credential,
  sessionRows = [{ id: sessionId, user_id: userId }],
} = {}) {
  const calls = []
  const rateLimits = new Map()
  let now = Date.now()
  const client = {
    async query(text, values) {
      calls.push({ text, values })
      if (text.includes('SELECT DISTINCT key_id')) {
        return {
          rows: [...rateLimits.values()]
            .filter((state) => state.windowExpiresAt > now)
            .map(({ keyId }) => ({ key_id: Buffer.from(keyId, 'hex') })),
        }
      }
      if (
        text.includes('DELETE FROM public.login_rate_limits')
        && text.includes('FOR UPDATE SKIP LOCKED')
      ) {
        const expired = [...rateLimits.entries()]
          .filter(([, state]) => state.windowExpiresAt <= now)
          .sort((left, right) => left[1].windowExpiresAt - right[1].windowExpiresAt)[0]
        if (expired) rateLimits.delete(expired[0])
        return { rows: [] }
      }
      if (text.includes('DELETE FROM public.login_rate_limits')) {
        rateLimits.delete(`${values[0].toString('hex')}:${values[1].toString('hex')}`)
        return { rows: [] }
      }
      if (text.includes('SELECT GREATEST') && text.includes('login_rate_limits')) {
        const state = rateLimits.get(`${values[0].toString('hex')}:${values[1].toString('hex')}`)
        const retryAfter = state?.windowExpiresAt > now && state.delayUntil > now
          ? Math.ceil((state.delayUntil - now) / 1000)
          : 0
        return { rows: retryAfter > 0 ? [{ retry_after: retryAfter }] : [] }
      }
      if (text.includes('INSERT INTO public.login_rate_limits')) {
        const keyId = values[0].toString('hex')
        const key = `${keyId}:${values[1].toString('hex')}`
        let state = rateLimits.get(key)
        if (!state || state.windowExpiresAt <= now) {
          state = {
            failedAttempts: 0,
            windowExpiresAt: now + 15 * 60 * 1000,
            keyId,
          }
        }
        state.failedAttempts += 1
        state.delayUntil = state.failedAttempts >= 5
          ? now + Math.min(30, 2 ** (state.failedAttempts - 5)) * 1000
          : 0
        rateLimits.set(key, state)
        return {
          rows: [{
            retry_after: state.delayUntil > now
              ? Math.ceil((state.delayUntil - now) / 1000)
              : 0,
          }],
        }
      }
      if (text.includes('FROM users u')) return { rows: credential ? [credential] : [] }
      if (text.includes('FROM user_credentials')) return { rows: credential ? [credential] : [] }
      if (text.includes('INSERT INTO user_sessions')) return { rows: sessionRows }
      if (text.includes('UPDATE user_sessions')) return { rows: sessionRows }
      if (text.includes('UPDATE user_credentials')) return { rows: [{ user_id: userId }] }
      if (text.includes('SELECT id FROM users')) return { rows: [{ id: userId }] }
      if (text.includes('INSERT INTO public.audit_logs')) return { rows: [] }
      return { rows: [] }
    },
  }

  return {
    calls,
    rateLimits,
    setNow(value) {
      now = value
    },
    getNow() {
      return now
    },
    readOnlyTransaction: (operation) => operation(client),
    integrityTransaction: async (operation) => operation({
      query: client.query,
      withCredentialUserLocks: async (userIds, credentialOperation) => {
        assert.deepEqual(userIds, [userId])
        return credentialOperation({ query: client.query })
      },
    }),
  }
}

function createRevocationDatabase({ sessionCount, failAudit = false }) {
  const calls = []
  let activeSessions = Array.from({ length: sessionCount }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index + 10).padStart(12, '0')}`,
  }))
  const client = {
    async query(text, values) {
      calls.push({ text, values })
      if (text.includes('SELECT id FROM users')) return { rows: [{ id: userId }] }
      if (text.includes('UPDATE user_sessions')) {
        const revoked = activeSessions
        activeSessions = []
        return { rows: revoked }
      }
      if (text.includes('INSERT INTO public.audit_logs') && failAudit) {
        throw new Error('simulated audit persistence failure')
      }
      return { rows: [] }
    },
    release() {
      calls.push({ text: 'release' })
    },
  }
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => ({
      connect: async () => client,
      end: async () => {},
    }),
    onDatabaseError: () => {},
  })

  return { calls, database }
}

function createLogoutDatabase({ revokedSession, failAudit = false }) {
  const calls = []
  let sessionToRevoke = revokedSession
  const client = {
    async query(text, values) {
      calls.push({ text, values })
      if (text.includes('UPDATE user_sessions')) {
        const row = sessionToRevoke
        sessionToRevoke = null
        return { rows: row ? [row] : [] }
      }
      if (text.includes('INSERT INTO public.audit_logs') && failAudit) {
        throw new Error('simulated audit persistence failure')
      }
      return { rows: [] }
    },
    release() {
      calls.push({ text: 'release' })
    },
  }
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => ({
      connect: async () => client,
      end: async () => {},
    }),
    onDatabaseError: () => {},
  })

  return { calls, database }
}

test('hashes and verifies Argon2id passwords while enforcing policy', async () => {
  const hash = await hashPassword(goodPassword)

  assert.match(hash, /^\$argon2id\$/)
  assert.equal(await argon2.verify(hash, goodPassword), true)
  assert.equal(await argon2.verify(hash, 'a different password'), false)
  await assert.rejects(hashPassword('too short'), { code: 'INVALID_PASSWORD' })
  await assert.rejects(hashPassword('🙂'.repeat(257)), { code: 'INVALID_PASSWORD' })
})

test('canonicalizes email, creates an opaque session, and persists only its digest', async () => {
  const passwordHash = await hashPassword(goodPassword)
  const database = createFakeDatabase({
    credential: { user_id: userId, password_hash: passwordHash, status: 'active' },
  })
  const token = Buffer.alloc(32, 11).toString('base64url')
  const requestId = '00000000-0000-4000-8000-000000000010'
  const service = createAuthService({
    ...database,
    makeSessionToken: () => token,
    makeSessionId: () => sessionId,
  })

  const result = await service.login({
    email: '  PERSON@EXAMPLE.TEST ',
    password: goodPassword,
    requestId,
  })
  const insert = database.calls.find(({ text }) => text.includes('INSERT INTO user_sessions'))

  assert.deepEqual(result, { userId, token })
  assert.deepEqual(insert.values, [sessionId, userId, digestSessionToken(token)])
  assert.equal(insert.values.includes(token), false)
  const credentialLookup = database.calls.find(({ text }) => text.includes('FROM users u'))
  assert.deepEqual(credentialLookup.values, ['person@example.test'])
  assert.ok(database.calls.some(({ text }) => text.includes('FROM user_credentials')))
  const auditEvents = database.calls.filter(({ text }) => text.includes('INSERT INTO public.audit_logs'))
  assert.equal(auditEvents.length, 1)
  assert.deepEqual(auditEvents[0].values.slice(1, 6), [
    userId,
    'auth.login.succeeded',
    'user',
    userId,
    requestId,
  ])
})

test('returns identical generic login errors for unknown and invalid credentials', async () => {
  async function failedLogin(credential, password = goodPassword) {
    const requestId = '00000000-0000-4000-8000-000000000011'
    const database = createFakeDatabase({ credential })
    const auditFailures = []
    const service = createAuthService({
      ...database,
      hash: async () => 'dummy-argon-hash',
      verify: async (hash, password) =>
        hash === 'known-hash' && password === goodPassword,
      makeSessionToken: () => Buffer.alloc(32, 3).toString('base64url'),
      onAuditFailure: (action) => auditFailures.push(action),
    })

    try {
      await service.login({ email: 'person@example.test', password, requestId })
      assert.fail('login should fail')
    } catch (error) {
      const auditEvents = database.calls.filter(({ text }) => text.includes('INSERT INTO public.audit_logs'))
      assert.equal(auditEvents.length, 1)
      assert.deepEqual(auditEvents[0].values.slice(1, 6), [
        null,
        'auth.login.failed',
        'authentication',
        null,
        requestId,
      ])
      assert.equal(
        auditEvents[0].values.some((value) =>
          value === 'person@example.test' || value === password || value === 'known-hash'),
        false,
      )
      assert.deepEqual(auditFailures, [])
      return {
        response: { statusCode: error.statusCode, code: error.code, message: error.message },
        database,
      }
    }
  }

  const unknown = await failedLogin(null)
  const badPassword = await failedLogin({
    user_id: userId,
    password_hash: 'known-hash',
    status: 'active',
  }, 'incorrect password value')
  const inactive = await failedLogin({
    user_id: userId,
    password_hash: 'known-hash',
    status: 'disabled',
  })
  const unknownStatus = await failedLogin({
    user_id: userId,
    password_hash: 'known-hash',
    status: 'future-status',
  })
  const emptyStatus = await failedLogin({
    user_id: userId,
    password_hash: 'known-hash',
    status: '',
  })
  const nullStatus = await failedLogin({
    user_id: userId,
    password_hash: 'known-hash',
    status: null,
  })

  assert.deepEqual(unknown.response, badPassword.response)
  assert.deepEqual(unknown.response, inactive.response)
  assert.deepEqual(unknown.response, unknownStatus.response)
  assert.deepEqual(unknown.response, emptyStatus.response)
  assert.deepEqual(unknown.response, nullStatus.response)
  assert.equal(unknown.response.statusCode, 401)
  assert.equal(unknown.response.message, 'Invalid email or password')
})

test('applies account-only progressive delays after five failed attempts', async () => {
  const database = createFakeDatabase()
  const service = createAuthService({
    ...database,
    hash: async () => 'dummy-argon-hash',
    verify: async () => false,
    onAuditFailure: () => {},
  })
  const expectedRetryAfter = [1, 2, 4, 8, 16, 30, 30]

  for (let attempt = 1; attempt <= 11; attempt += 1) {
    let error
    try {
      await service.login({ email: 'person@example.test', password: goodPassword })
    } catch (caught) {
      error = caught
    }

    if (attempt < 5) {
      assert.equal(error.statusCode, 401, `attempt ${attempt}`)
      continue
    }

    const retryAfter = expectedRetryAfter[attempt - 5]
    assert.equal(error.statusCode, 429, `attempt ${attempt}`)
    assert.equal(error.code, 'LOGIN_RATE_LIMITED')
    assert.equal(error.retryAfterSeconds, retryAfter)
    database.setNow(database.getNow() + retryAfter * 1000)
  }

  const accountQueries = database.calls.filter(({ text }) =>
    text.includes('login_rate_limits'))
  assert.ok(accountQueries.length > 0)
  assert.ok(accountQueries.every(({ values }) =>
    values.every((value) => Buffer.isBuffer(value) || value === undefined)))
  assert.ok(accountQueries.every(({ values }) =>
    !values.includes('person@example.test')))
})

test('does not verify a password while the account rate-limit delay is active', async () => {
  const database = createFakeDatabase()
  database.setNow(1_000_000)
  let verifyCalls = 0
  const service = createAuthService({
    ...database,
    hash: async () => 'dummy-argon-hash',
    verify: async () => {
      verifyCalls += 1
      return false
    },
    onAuditFailure: () => {},
  })

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    let error
    try {
      await service.login({ email: 'person@example.test', password: goodPassword })
    } catch (caught) {
      error = caught
    }

    assert.ok(error, `attempt ${attempt} should reject`)
    assert.equal(error.statusCode, attempt < 5 ? 401 : 429, `attempt ${attempt}`)
  }

  assert.equal(verifyCalls, 5)
  await assert.rejects(
    service.login({ email: 'person@example.test', password: goodPassword }),
    (error) => {
      assert.equal(error.statusCode, 429)
      assert.equal(error.code, 'LOGIN_RATE_LIMITED')
      assert.equal(error.retryAfterSeconds, 1)
      return true
    },
  )
  assert.equal(verifyCalls, 5)
})

test('uses only the canonical account identifier and ignores IP-like request metadata', async () => {
  const database = createFakeDatabase()
  const service = createAuthService({
    ...database,
    hash: async () => 'dummy-argon-hash',
    verify: async () => false,
    onAuditFailure: () => {},
  })

  await assert.rejects(service.login({
    email: '  PERSON@EXAMPLE.TEST ',
    password: goodPassword,
    ip: 'untrusted-source',
    headers: { 'x-forwarded-for': 'untrusted-forwarded-value' },
  }), { statusCode: 401 })
  await assert.rejects(service.login({
    email: 'person@example.test',
    password: goodPassword,
    ip: 'different-source',
    headers: { 'x-real-ip': 'different-forwarded-value' },
  }), { statusCode: 401 })

  const digestValues = database.calls
    .filter(({ text, values }) =>
      text.includes('login_rate_limits') && Buffer.isBuffer(values[0]))
    .map(({ values }) => values[0])
  assert.ok(digestValues.length >= 4)
  assert.ok(digestValues.every((value) => Buffer.isBuffer(value)))
  assert.ok(digestValues.every((value) => value.equals(digestValues[0])))
})

test('expires the account failure window and recovers after fifteen minutes', async () => {
  const database = createFakeDatabase()
  const service = createAuthService({
    ...database,
    hash: async () => 'dummy-argon-hash',
    verify: async () => false,
    onAuditFailure: () => {},
  })

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    await assert.rejects(
      service.login({ email: 'person@example.test', password: goodPassword }),
      { statusCode: attempt === 5 ? 429 : 401 },
    )
    if (attempt === 5) database.setNow(database.getNow() + 1000)
  }

  const windowStartedAt = database.getNow()
  database.setNow(windowStartedAt + 15 * 60 * 1000 + 1)
  await assert.rejects(
    service.login({ email: 'person@example.test', password: goodPassword }),
    { statusCode: 401 },
  )
  const state = [...database.rateLimits.values()]
    .find((entry) => entry.windowExpiresAt > database.getNow())
  assert.equal(state.failedAttempts, 1)
})

test('successful authentication clears account failure state and preserves login result', async () => {
  const database = createFakeDatabase({
    credential: { user_id: userId, password_hash: 'known-hash', status: 'active' },
  })
  const failedService = createAuthService({
    ...database,
    hash: async () => 'dummy-argon-hash',
    verify: async () => false,
    onAuditFailure: () => {},
  })
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    await assert.rejects(
      failedService.login({ email: 'person@example.test', password: goodPassword }),
      { statusCode: 401 },
    )
  }

  const token = Buffer.alloc(32, 12).toString('base64url')
  const successfulService = createAuthService({
    ...database,
    verify: async () => true,
    makeSessionToken: () => token,
    makeSessionId: () => sessionId,
  })
  assert.deepEqual(
    await successfulService.login({ email: 'person@example.test', password: goodPassword }),
    { userId, token },
  )
  assert.equal(database.rateLimits.size, 0)

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    await assert.rejects(
      failedService.login({ email: 'person@example.test', password: goodPassword }),
      { statusCode: 401 },
    )
  }
  await assert.rejects(
    failedService.login({ email: 'person@example.test', password: goodPassword }),
    { statusCode: 429, retryAfterSeconds: 1 },
  )
})

test('requires the prior HMAC key during overlap and rejects a one-step rotation', async () => {
  const database = createFakeDatabase()
  const oldKeyService = createAuthService({
    ...database,
    rateLimitHmacKey: TEST_RATE_LIMIT_HMAC_KEY,
    previousRateLimitHmacKey: null,
    hash: async () => 'dummy-argon-hash',
    verify: async () => false,
    onAuditFailure: () => {},
  })
  await assert.rejects(
    oldKeyService.login({ email: 'person@example.test', password: goodPassword }),
    { statusCode: 401 },
  )

  const unsafeRotation = createAuthService({
    ...database,
    rateLimitHmacKey: NEXT_RATE_LIMIT_HMAC_KEY,
    previousRateLimitHmacKey: null,
    onRateLimitStoreError: () => {},
  })
  await assert.rejects(
    unsafeRotation.login({ email: 'person@example.test', password: goodPassword }),
    { statusCode: 503, code: 'LOGIN_RATE_LIMIT_UNAVAILABLE' },
  )
})

test('reads, increments, and clears both key versions during a controlled overlap', async () => {
  const database = createFakeDatabase()
  const oldService = createAuthService({
    ...database,
    rateLimitHmacKey: TEST_RATE_LIMIT_HMAC_KEY,
    previousRateLimitHmacKey: null,
    hash: async () => 'dummy-argon-hash',
    verify: async () => false,
    onAuditFailure: () => {},
  })
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await assert.rejects(
      oldService.login({ email: 'person@example.test', password: goodPassword }),
      { statusCode: 401 },
    )
  }

  const overlapService = createAuthService({
    ...database,
    rateLimitHmacKey: NEXT_RATE_LIMIT_HMAC_KEY,
    previousRateLimitHmacKey: TEST_RATE_LIMIT_HMAC_KEY,
    hash: async () => 'dummy-argon-hash',
    verify: async () => false,
    onAuditFailure: () => {},
  })
  await assert.rejects(
    overlapService.login({ email: 'person@example.test', password: goodPassword }),
    { statusCode: 429, retryAfterSeconds: 1 },
  )
  assert.equal(database.rateLimits.size, 2)

  const noOverlapService = createAuthService({
    ...database,
    rateLimitHmacKey: NEXT_RATE_LIMIT_HMAC_KEY,
    previousRateLimitHmacKey: null,
    onRateLimitStoreError: () => {},
  })
  await assert.rejects(
    noOverlapService.login({ email: 'person@example.test', password: goodPassword }),
    { statusCode: 503, code: 'LOGIN_RATE_LIMIT_UNAVAILABLE' },
  )

  database.setNow(database.getNow() + 15 * 60 * 1000 + 1)
  await assert.rejects(
    noOverlapService.login({ email: 'person@example.test', password: goodPassword }),
    { statusCode: 401 },
  )
})

test('linearizes concurrent successful and failed logins as safe reset-or-increment outcomes', async () => {
  async function runOrderedRace(successFirst) {
    const database = createFakeDatabase({
      credential: { user_id: userId, password_hash: 'known-hash', status: 'active' },
    })
    let releaseSuccess
    let releaseFailure
    const successGate = new Promise((resolve) => { releaseSuccess = resolve })
    const failureGate = new Promise((resolve) => { releaseFailure = resolve })
    const service = createAuthService({
      ...database,
      verify: async (_hash, password) => {
        if (password === goodPassword) {
          await successGate
          return true
        }
        await failureGate
        return false
      },
      onAuditFailure: () => {},
    })
    const failedLogin = service.login({
      email: 'person@example.test',
      password: 'incorrect password value',
    })
    const successfulLogin = service.login({
      email: 'person@example.test',
      password: goodPassword,
    })

    if (successFirst) {
      releaseSuccess()
      await successfulLogin
      releaseFailure()
      await assert.rejects(failedLogin, { statusCode: 401 })
      assert.equal(database.rateLimits.size, 1)
      assert.equal([...database.rateLimits.values()][0].failedAttempts, 1)
    } else {
      releaseFailure()
      await assert.rejects(failedLogin, { statusCode: 401 })
      releaseSuccess()
      await successfulLogin
      assert.equal(database.rateLimits.size, 0)
    }
  }

  await runOrderedRace(true)
  await runOrderedRace(false)
})

test('returns equivalent rate-limit failures for existing and nonexistent accounts', async () => {
  async function failFiveTimes(credential) {
    const database = createFakeDatabase({ credential })
    const service = createAuthService({
      ...database,
      hash: async () => 'dummy-argon-hash',
      verify: async () => false,
      onAuditFailure: () => {},
    })
    const responses = []
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await service.login({ email: 'person@example.test', password: goodPassword })
      } catch (error) {
        responses.push({
          statusCode: error.statusCode,
          code: error.code,
          message: error.message,
          retryAfterSeconds: error.retryAfterSeconds,
        })
      }
    }
    return responses
  }

  const existing = await failFiveTimes({
    user_id: userId,
    password_hash: 'known-hash',
    status: 'active',
  })
  const nonexistent = await failFiveTimes(null)
  assert.deepEqual(existing, nonexistent)
  assert.deepEqual(existing.map(({ statusCode }) => statusCode), [401, 401, 401, 401, 429])
})

test('fails closed with 503 when rate-limit key or storage is unavailable', async () => {
  const database = createFakeDatabase()
  const missingKeyService = createAuthService({
    ...database,
    rateLimitHmacKey: null,
    onRateLimitStoreError: () => {},
  })
  await assert.rejects(
    missingKeyService.login({ email: 'person@example.test', password: goodPassword }),
    { statusCode: 503, code: 'LOGIN_RATE_LIMIT_UNAVAILABLE' },
  )
  assert.equal(database.calls.length, 0)

  const unavailableStoreService = createAuthService({
    ...database,
    rateLimitTransaction: async () => {
      throw new Error('simulated private database failure')
    },
    onRateLimitStoreError: () => {},
  })
  await assert.rejects(
    unavailableStoreService.login({ email: 'person@example.test', password: goodPassword }),
    { statusCode: 503, code: 'LOGIN_RATE_LIMIT_UNAVAILABLE' },
  )
})

test('keeps invalid-credential responses unchanged when failed-login Audit storage fails', async () => {
  const database = createFakeDatabase()
  const auditFailures = []
  const service = createAuthService({
    ...database,
    integrityTransaction: async (operation) => database.integrityTransaction((transaction) =>
      operation({
        query: async (text, values) => {
          if (text.includes('INSERT INTO public.audit_logs')) throw new Error('private database detail')
          return transaction.query(text, values)
        },
      })),
    hash: async () => 'dummy-argon-hash',
    verify: async () => false,
    onAuditFailure: (action) => auditFailures.push(action),
  })

  await assert.rejects(
    service.login({ email: 'person@example.test', password: goodPassword }),
    { statusCode: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
  )
  assert.deepEqual(auditFailures, ['auth.login.failed'])
})

test('records authenticated authorization denials with the Actor and Request IDs', async () => {
  const request = await establishAuthenticatedRequest('viewer')
  request.requestId = '00000000-0000-4000-8000-000000000012'
  const auditCalls = []
  const authorize = createAuthorize('auditLogs', 'read', {
    auditTransaction: async (operation) => operation({
      async query(_text, values) {
        auditCalls.push(values)
        return { rows: [] }
      },
    }),
    recordAudit: (transaction, event) =>
      writeAuditEventBestEffort(transaction, event, () => {}),
  })
  let authorizationError

  await authorize(request, {}, (error) => { authorizationError = error })

  assert.equal(authorizationError?.statusCode, 403)
  assert.deepEqual(auditCalls[0].slice(1, 6), [
    userId,
    'auth.authorization.denied',
    'authorization',
    null,
    request.requestId,
  ])
})

test('preserves authenticated 403 when Audit persistence fails', async () => {
  const request = await establishAuthenticatedRequest('viewer')
  const authorize = createAuthorize('auditLogs', 'read', {
    auditTransaction: async (operation) => operation({
      async query() {
        throw new Error('private database detail')
      },
    }),
    recordAudit: (transaction, event) =>
      writeAuditEventBestEffort(transaction, event, () => {}),
  })
  let authorizationError

  await authorize(request, {}, (error) => { authorizationError = error })

  assert.equal(authorizationError?.statusCode, 403)
  assert.equal(authorizationError?.code, 'FORBIDDEN')
})

test('validates and revokes sessions using only token digests', async () => {
  const database = createFakeDatabase({
    credential: { user_id: userId, password_hash: 'known-hash', status: 'active' },
  })
  const service = createAuthService(database)
  const token = Buffer.alloc(32, 5).toString('base64url')

  await service.validateSession(token)
  await service.logout(token)
  const updates = database.calls.filter(({ text }) => text.includes('UPDATE user_sessions'))

  assert.equal(updates.length, 2)
  for (const update of updates) {
    assert.deepEqual(update.values, [digestSessionToken(token)])
    assert.equal(update.values.includes(token), false)
  }
  const auditEvents = database.calls.filter(({ text }) => text.includes('INSERT INTO public.audit_logs'))
  assert.equal(auditEvents.length, 1)
  assert.deepEqual(auditEvents[0].values.slice(1, 6), [
    userId,
    'auth.logout.succeeded',
    'user_session',
    sessionId,
    null,
  ])
  assert.equal(await service.validateSession('invalid'), null)
})

test('integrates revocation and password-change audit events when rows are affected', {
  skip: !moduleMockingAvailable,
}, async () => {
  const database = createFakeDatabase()
  const service = createAuthService({
    ...database,
    hash: async (password) => `argon2id:${password}`,
  })
  const actorContext = await createTrustedActorContext()

  const firstRevocationCount = await service.revokeAllSessionsForUser(userId, actorContext)
  const passwordResetRevocationCount = await service.replacePasswordAndRevokeSessions(
    userId,
    goodPassword,
    actorContext,
  )

  const credentialUpdateIndex = database.calls.findIndex(({ text }) =>
    text.includes('UPDATE user_credentials'))
  const sessionRevokeIndex = database.calls.findIndex(({ text }, index) =>
    index > credentialUpdateIndex && text.includes('UPDATE user_sessions'))
  assert.ok(credentialUpdateIndex >= 0)
  assert.ok(sessionRevokeIndex > credentialUpdateIndex)
  assert.deepEqual(database.calls[credentialUpdateIndex].values, [
    `argon2id:${goodPassword}`,
    userId,
  ])
  assert.equal(
    database.calls.filter(({ text }) => text.includes('INSERT INTO public.audit_logs')).length,
    3,
  )
  const auditValues = database.calls
    .filter(({ text }) => text.includes('INSERT INTO public.audit_logs'))
    .flatMap(({ values }) => values)
  assert.equal(auditValues.includes(goodPassword), false)
  assert.equal(auditValues.includes(`argon2id:${goodPassword}`), false)
  assert.equal(firstRevocationCount, 1)
  assert.equal(passwordResetRevocationCount, 1)
})

test('rejects fabricated or request-shaped actor contexts for sensitive operations', async () => {
  let transactionStarted = false
  const service = createAuthService({
    integrityTransaction: async (operation) => {
      transactionStarted = true
      return operation({
        withCredentialUserLocks: async () => ({ query: async () => ({ rows: [] }) }),
      })
    },
    hash: async () => 'argon2id-hash',
  })

  const forgedContexts = [
    userId,
    { userId, role: 'admin' },
    Object.assign({}, { userId, role: 'admin' }),
    {
      body: { userId },
      query: { userId },
      headers: { 'x-user-id': userId },
    },
  ]
  for (const context of forgedContexts) {
    await assert.rejects(
      service.replacePasswordAndRevokeSessions(userId, goodPassword, context),
      TypeError,
    )
    await assert.rejects(service.revokeAllSessionsForUser(userId, context), TypeError)
  }
  assert.equal(transactionStarted, false)
})

test('only Session middleware can mint trusted actor contexts', {
  skip: !moduleMockingAvailable,
}, async () => {
  const request = await establishAuthenticatedRequest('viewer')
  const actorContext = request.auth
  const copiedContext = { ...actorContext }

  assert.equal(isTrustedAuthContext(actorContext), true)
  assert.equal(isTrustedAuthContext(copiedContext), false)
  assert.equal(isTrustedAuthContext({ userId, role: 'admin' }), false)
  assert.equal('createTrustedAuthContext' in sessionMiddleware, false)
  assert.equal('createRequireSession' in sessionMiddleware, false)
  assert.equal(actorContext.userId, userId)
  assert.equal(actorContext.role, 'viewer')
  assert.equal(request.auth.userId, userId)

  let authorizationError
  await createAuthorize('devices', 'update', {
    auditTransaction: async (operation) => operation(middlewareClient),
    recordAudit: (transaction, event) =>
      writeAuditEventBestEffort(transaction, event, () => {}),
  })(request, {}, (error) => { authorizationError = error })
  assert.equal(authorizationError.code, 'FORBIDDEN')

  const { calls, database } = createRevocationDatabase({ sessionCount: 1 })
  const service = createAuthService({ integrityTransaction: database.withIntegrityTransaction })
  await service.revokeAllSessionsForUser(userId, actorContext)
  const auditCall = calls.find(({ text }) => text.includes('INSERT INTO public.audit_logs'))
  assert.equal(auditCall.values[1], userId)
  await assert.rejects(
    service.revokeAllSessionsForUser(userId, copiedContext),
    TypeError,
  )
})

test('Session response uses the current trusted Role and rejects an invalidated Session', {
  skip: !moduleMockingAvailable,
}, async () => {
  const controller = createAuthController()
  const roleMappings = [
    ['admin', 'Admin'],
    ['network-engineer', 'Network Engineer'],
    ['viewer', 'Viewer'],
  ]

  for (const [roleCode, expectedRole] of roleMappings) {
    const request = await establishAuthenticatedRequest(roleCode)
    const response = {
      statusCode: undefined,
      body: undefined,
      headers: {},
      setHeader(name, value) { this.headers[name] = value },
      status(code) { this.statusCode = code; return this },
      json(body) { this.body = body; return this },
    }

    controller.getSession(request, response, assert.fail)
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.body, { userId, role: expectedRole })
  }

  middlewareSession = null
  const invalidRequest = {
    headers: { cookie: `${SESSION_COOKIE_NAME}=${createSessionToken()}` },
    auth: { userId, role: 'admin' },
  }
  const responseHeaders = {}
  let receivedError
  await requireSession(invalidRequest, {
    setHeader(name, value) {
      responseHeaders[name] = value
    },
  }, (error) => {
    receivedError = error
  })

  assert.equal(receivedError?.code, 'AUTHENTICATION_REQUIRED')
  assert.match(responseHeaders['Set-Cookie'], /Max-Age=0/)
  assert.equal(hasAuthenticatedSession(invalidRequest), false)
  assert.equal(isTrustedAuthContext(invalidRequest.auth), false)
})

test('rejects invalid Session results without trusting request-supplied identity', {
  skip: !moduleMockingAvailable,
}, async () => {
  middlewareSession = null
  const request = {
    headers: { cookie: `${SESSION_COOKIE_NAME}=${createSessionToken()}` },
    body: { userId: '00000000-0000-4000-8000-000000000099' },
    query: { userId: '00000000-0000-4000-8000-000000000098' },
    auth: { userId: '00000000-0000-4000-8000-000000000097', role: 'admin' },
  }
  const responseHeaders = {}
  let receivedError

  await requireSession(request, {
    setHeader(name, value) {
      responseHeaders[name] = value
    },
  }, (error) => {
    receivedError = error
  })

  assert.equal(receivedError.code, 'AUTHENTICATION_REQUIRED')
  assert.match(responseHeaders['Set-Cookie'], /Max-Age=0/)
  assert.equal(hasAuthenticatedSession(request), false)
  assert.equal(isTrustedAuthContext(request.auth), false)
})

test('records revocation events only for one or more sessions actually revoked', {
  skip: !moduleMockingAvailable,
}, async () => {
  const actorContext = await createTrustedActorContext()

  for (const sessionCount of [0, 1, 3]) {
    const { calls, database } = createRevocationDatabase({ sessionCount })
    const service = createAuthService({ integrityTransaction: database.withIntegrityTransaction })

    assert.equal(
      await service.revokeAllSessionsForUser(userId, actorContext),
      sessionCount,
    )
    assert.equal(
      calls.filter(({ text }) => text.includes('INSERT INTO public.audit_logs')).length,
      sessionCount > 0 ? 1 : 0,
    )
    assert.ok(calls.findIndex(({ text }) => text.includes('INSERT INTO public.audit_logs')) < 0
      || calls.findIndex(({ text }) => text.includes('INSERT INTO public.audit_logs'))
        < calls.findIndex(({ text }) => text === 'COMMIT'))
    assert.equal(calls.at(-1).text, 'release')
  }
})

test('repeated all-session revocation is idempotent and emits no duplicate event', {
  skip: !moduleMockingAvailable,
}, async () => {
  const actorContext = await createTrustedActorContext()
  const { calls, database } = createRevocationDatabase({ sessionCount: 1 })
  const service = createAuthService({ integrityTransaction: database.withIntegrityTransaction })

  assert.equal(await service.revokeAllSessionsForUser(userId, actorContext), 1)
  assert.equal(await service.revokeAllSessionsForUser(userId, actorContext), 0)
  assert.equal(calls.filter(({ text }) => text.includes('INSERT INTO public.audit_logs')).length, 1)
  assert.equal(calls.filter(({ text }) => text === 'COMMIT').length, 2)
})

test('rolls back session revocation when its audit insert fails', {
  skip: !moduleMockingAvailable,
}, async () => {
  const actorContext = await createTrustedActorContext()
  const { calls, database } = createRevocationDatabase({
    sessionCount: 2,
    failAudit: true,
  })

  test('self-service session revocation carries Request ID into transactional Audit events', {
    skip: !moduleMockingAvailable,
  }, async () => {
    const actorContext = await createTrustedActorContext()
    const requestId = '00000000-0000-4000-8000-000000000012'
    const { calls, database } = createRevocationDatabase({ sessionCount: 2 })
    const service = createAuthService({ integrityTransaction: database.withIntegrityTransaction })

    assert.equal(await service.revokeOtherSession(otherSessionId, actorContext, requestId), true)
    const revokeCall = calls.find(({ text }) => text.startsWith('UPDATE user_sessions'))
    assert.deepEqual(revokeCall.values, [userId, sessionId, otherSessionId])
    const auditCall = calls.find(({ text }) => text.includes('INSERT INTO public.audit_logs'))
    assert.equal(auditCall.values[5], requestId)
    assert.ok(calls.findIndex(({ text }) => text.includes('INSERT INTO public.audit_logs'))
      < calls.findIndex(({ text }) => text === 'COMMIT'))
    await database.close()
  })

  test('rolls back self-service session revocation when its Audit insert fails', {
    skip: !moduleMockingAvailable,
  }, async () => {
    const actorContext = await createTrustedActorContext()
    const { calls, database } = createRevocationDatabase({ sessionCount: 1, failAudit: true })
    const service = createAuthService({ integrityTransaction: database.withIntegrityTransaction })

    await assert.rejects(service.revokeOtherSessions(
      actorContext,
      '00000000-0000-4000-8000-000000000012',
    ), {
      code: 'DATABASE_OPERATION_FAILED',
    })
    assert.equal(calls.some(({ text }) => text === 'COMMIT'), false)
    assert.equal(calls.filter(({ text }) => text === 'ROLLBACK').length, 1)
    await database.close()
  })
  const service = createAuthService({ integrityTransaction: database.withIntegrityTransaction })

  await assert.rejects(
    service.revokeAllSessionsForUser(userId, actorContext),
    { code: 'DATABASE_OPERATION_FAILED' },
  )

  assert.equal(calls.filter(({ text }) => text.includes('UPDATE user_sessions')).length, 1)
  assert.equal(calls.some(({ text }) => text === 'COMMIT'), false)
  assert.equal(calls.filter(({ text }) => text === 'ROLLBACK').length, 1)
  assert.equal(calls.at(-1).text, 'release')
})

test('password change remains audited but emits no revocation event when zero sessions change', {
  skip: !moduleMockingAvailable,
}, async () => {
  const actorContext = await createTrustedActorContext()
  const database = createFakeDatabase({ sessionRows: [] })
  const service = createAuthService({
    ...database,
    hash: async () => 'argon2id-hash',
  })

  assert.equal(
    await service.replacePasswordAndRevokeSessions(userId, goodPassword, actorContext),
    0,
  )
  const auditEvents = database.calls
    .filter(({ text }) => text.includes('INSERT INTO public.audit_logs'))
    .map(({ values }) => values[2])
  assert.deepEqual(auditEvents, ['auth.password.changed'])
})

test('Admin password reset uses one integrity transaction and preserves Credential status', {
  skip: !moduleMockingAvailable,
}, async () => {
  const actorContext = await createTrustedActorContext('admin')
  const targetUserId = '00000000-0000-4000-8000-000000000099'
  const state = {
    credential: {
      user_id: targetUserId,
      password_hash: 'old-hash',
      status: 'pending',
      updated_at: null,
      password_changed_at: null,
    },
    sessions: [
      { id: 'session-one', user_id: targetUserId, revoked_at: null },
      { id: 'session-two', user_id: targetUserId, revoked_at: null },
    ],
    audits: [],
  }
  const calls = []
  let snapshot
  let connectedClient
  const client = {
    async query(text, values) {
      calls.push({ text, values, client: this })
      if (text === 'BEGIN') snapshot = structuredClone(state)
      if (text === 'ROLLBACK') Object.assign(state, snapshot)
      if (text.includes('SELECT id FROM users WHERE id = $1 FOR UPDATE')) {
        return { rows: [{ id: values[0] }] }
      }
      if (text.includes('UPDATE user_credentials')) {
        state.credential.password_hash = values[0]
        state.credential.updated_at = new Date()
        state.credential.password_changed_at = new Date()
        return { rows: [{ user_id: values[1] }] }
      }
      if (text.includes('UPDATE user_sessions')) {
        const revoked = state.sessions.filter((session) => session.revoked_at === null)
        revoked.forEach((session) => { session.revoked_at = new Date() })
        return { rows: revoked.map(({ id }) => ({ id })) }
      }
      if (text.includes('INSERT INTO public.audit_logs')) {
        state.audits.push(values[2])
        return { rows: [] }
      }
      return { rows: [] }
    },
    release() {
      calls.push({ text: 'release', client: this })
    },
  }
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => ({
      async connect() {
        connectedClient = client
        return client
      },
      async end() {},
    }),
  })
  const service = createAuthService({
    integrityTransaction: database.withIntegrityTransaction,
    hash: async (value) => `argon2id:${value}`,
  })

  assert.equal(
    await service.replacePasswordAndRevokeSessions(
      targetUserId,
      goodPassword,
      actorContext,
    ),
    2,
  )
  assert.equal(state.credential.password_hash, `argon2id:${goodPassword}`)
  assert.equal(state.credential.status, 'pending')
  assert.equal(state.sessions.every((session) => session.revoked_at instanceof Date), true)
  assert.deepEqual(state.audits, ['auth.password.changed', 'auth.sessions.revoked'])
  assert.equal(calls.every((call) => call.client === connectedClient), true)

  const statements = calls.map(({ text }) => text)
  const advisoryLockIndex = statements.findIndex((text) =>
    text.includes('SELECT pg_advisory_xact_lock'))
  const userRowLockIndex = statements.findIndex((text) =>
    text.includes('SELECT id FROM users'))
  const credentialUpdateIndex = statements.findIndex((text) =>
    text.includes('UPDATE user_credentials'))
  const sessionRevocationIndex = statements.findIndex((text) =>
    text.includes('UPDATE user_sessions'))
  const auditInsertIndex = statements.findIndex((text) =>
    text.includes('INSERT INTO public.audit_logs'))
  assert.ok(statements.indexOf('SET TRANSACTION ISOLATION LEVEL READ COMMITTED') < advisoryLockIndex)
  assert.ok(advisoryLockIndex < userRowLockIndex)
  assert.ok(userRowLockIndex < credentialUpdateIndex)
  assert.ok(credentialUpdateIndex < sessionRevocationIndex)
  assert.ok(sessionRevocationIndex < auditInsertIndex)
  assert.ok(statements.includes('COMMIT'))
  assert.equal(calls.filter(({ text }) => text === 'BEGIN').length, 1)
  await database.close()
})

test('password reset Audit failure rolls back Credential update and Session revocation', {
  skip: !moduleMockingAvailable,
}, async () => {
  const actorContext = await createTrustedActorContext('admin')
  const targetUserId = '00000000-0000-4000-8000-000000000099'
  const originalCredential = {
    user_id: targetUserId,
    password_hash: 'old-hash',
    status: 'active',
  }
  const originalSessions = [
    { id: 'session-one', user_id: targetUserId, revoked_at: null },
  ]
  const state = {
    credential: structuredClone(originalCredential),
    sessions: structuredClone(originalSessions),
  }
  const calls = []
  let snapshot
  const client = {
    async query(text, values) {
      calls.push({ text, values })
      if (text === 'BEGIN') snapshot = structuredClone(state)
      if (text === 'ROLLBACK') Object.assign(state, snapshot)
      if (text.includes('SELECT id FROM users WHERE id = $1 FOR UPDATE')) {
        return { rows: [{ id: values[0] }] }
      }
      if (text.includes('UPDATE user_credentials')) {
        state.credential.password_hash = values[0]
        return { rows: [{ user_id: values[1] }] }
      }
      if (text.includes('UPDATE user_sessions')) {
        state.sessions[0].revoked_at = new Date()
        return { rows: [{ id: state.sessions[0].id }] }
      }
      if (text.includes('INSERT INTO public.audit_logs')) {
        throw new Error('private Audit storage detail')
      }
      return { rows: [] }
    },
    release() {},
  }
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => ({
      async connect() { return client },
      async end() {},
    }),
    onDatabaseError() {},
  })
  const service = createAuthService({
    integrityTransaction: database.withIntegrityTransaction,
    hash: async () => 'argon2id:new-hash',
  })

  await assert.rejects(
    service.replacePasswordAndRevokeSessions(targetUserId, goodPassword, actorContext),
    (error) => {
      assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
      assert.doesNotMatch(error.message, /private Audit storage detail|argon2id:new-hash/)
      return true
    },
  )
  assert.deepEqual(state.credential, originalCredential)
  assert.deepEqual(state.sessions, originalSessions)
  assert.equal(calls.some(({ text }) => text === 'COMMIT'), false)
  assert.equal(calls.filter(({ text }) => text === 'ROLLBACK').length, 1)
  await database.close()
})

test('surfaces database failures instead of returning a success-shaped login', async () => {
  const service = createAuthService({
    readOnlyTransaction: async () => {
      throw new Error('database unavailable')
    },
    integrityTransaction: async (operation) => operation({ query: async () => ({ rows: [] }) }),
    onRateLimitStoreError: () => {},
  })

  await assert.rejects(
    service.login({ email: 'person@example.test', password: goodPassword }),
    (error) => {
      assert.equal(error.statusCode, 503)
      assert.equal(error.code, 'LOGIN_RATE_LIMIT_UNAVAILABLE')
      assert.equal(error.message, 'Authentication is temporarily unavailable')
      return true
    },
  )
})

test('does not create a session when a password reset races with login', async () => {
  const database = createFakeDatabase({
    credential: { user_id: userId, password_hash: 'old-hash', status: 'active' },
  })
  const originalQuery = database.integrityTransaction

  database.integrityTransaction = async (operation) => originalQuery(async (transaction) => {
    const originalLocks = transaction.withCredentialUserLocks
    transaction.withCredentialUserLocks = async (userIds, callback) =>
      originalLocks(userIds, async (repository) => callback({
        query: async (text, values) => {
          if (text.includes('FROM user_credentials')) {
            return { rows: [{ user_id: userId, password_hash: 'new-hash', status: 'active' }] }
          }
          return repository.query(text, values)
        },
      }))
    return operation(transaction)
  })
  const service = createAuthService({
    ...database,
    hash: async () => 'dummy-hash',
    verify: async () => true,
    makeSessionToken: () => Buffer.alloc(32, 4).toString('base64url'),
  })

  await assert.rejects(
    service.login({ email: 'person@example.test', password: goodPassword }),
    { code: 'INVALID_CREDENTIALS' },
  )
  assert.equal(database.calls.some(({ text }) => text.includes('INSERT INTO user_sessions')), false)
})

test('rolls back a failed session insert and does not return the raw token', async () => {
  const calls = []
  const credential = { user_id: userId, password_hash: 'verified-hash', status: 'active' }
  const client = {
    async query(text, values) {
      calls.push({ text, values })
      if (text.includes('FROM users u')) return { rows: [credential] }
      if (text.includes('FROM user_credentials')) return { rows: [credential] }
      if (text.includes('SELECT id FROM users')) return { rows: [{ id: userId }] }
      if (text.includes('INSERT INTO user_sessions')) throw new Error('simulated insert failure')
      return { rows: [] }
    },
    release() {
      calls.push({ text: 'release' })
    },
  }
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => ({
      connect: async () => client,
      end: async () => {},
    }),
    onDatabaseError: () => {},
  })
  const token = Buffer.alloc(32, 13).toString('base64url')
  const service = createAuthService({
    readOnlyTransaction: database.withReadOnlyTransaction,
    integrityTransaction: database.withIntegrityTransaction,
    hash: async () => 'dummy-hash',
    verify: async () => true,
    makeSessionToken: () => token,
    makeSessionId: () => sessionId,
  })

  await assert.rejects(
    service.login({ email: 'person@example.test', password: goodPassword }),
    { code: 'DATABASE_OPERATION_FAILED' },
  )

  assert.ok(calls.some(({ text }) => text === 'ROLLBACK'))
  assert.equal(calls.at(-1).text, 'release')
  assert.equal(calls.some(({ values = [] }) => values.includes(token)), false)
})

test('writes the login audit before commit and rolls back if that insert fails', async () => {
  for (const failAudit of [false, true]) {
    const calls = []
    const credential = { user_id: userId, password_hash: 'verified-hash', status: 'active' }
    const client = {
      async query(text, values) {
        calls.push({ text, values })
        if (text.includes('FROM users u')) return { rows: [credential] }
        if (text.includes('FROM user_credentials')) return { rows: [credential] }
        if (text.includes('SELECT id FROM users')) return { rows: [{ id: userId }] }
        if (text.includes('INSERT INTO user_sessions')) return { rows: [{ id: sessionId }] }
        if (text.includes('INSERT INTO public.audit_logs') && failAudit) {
          throw new Error('audit insert failure')
        }
        return { rows: [] }
      },
      release() {
        calls.push({ text: 'release' })
      },
    }
    const database = createDatabase({
      getDatabaseUrl: () => 'postgresql://test.invalid/db',
      createPool: () => ({
        connect: async () => client,
        end: async () => {},
      }),
      onDatabaseError: () => {},
    })
    const service = createAuthService({
      readOnlyTransaction: async (operation) => operation(client),
      integrityTransaction: database.withIntegrityTransaction,
      hash: async () => 'dummy-hash',
      verify: async () => true,
      makeSessionToken: () => Buffer.alloc(32, 15).toString('base64url'),
      makeSessionId: () => sessionId,
    })
    const auditIndexExpected = calls.length

    if (failAudit) {
      await assert.rejects(
        service.login({ email: 'person@example.test', password: goodPassword }),
        { code: 'DATABASE_OPERATION_FAILED' },
      )
      assert.equal(calls.some(({ text }) => text === 'COMMIT'), false)
      assert.equal(calls.some(({ text }) => text === 'ROLLBACK'), true)
    } else {
      const result = await service.login({ email: 'person@example.test', password: goodPassword })
      assert.equal(result.userId, userId)
      const auditIndex = calls.findIndex(({ text }) => text.includes('INSERT INTO public.audit_logs'))
      const commitIndex = calls.findIndex(({ text }) => text === 'COMMIT')
      assert.ok(auditIndex >= auditIndexExpected)
      assert.ok(commitIndex > auditIndex)
      assert.equal(calls.filter(({ text }) => text.includes('INSERT INTO public.audit_logs')).length, 1)
    }

    assert.equal(calls.at(-1).text, 'release')
  }
})

test('writes one logout audit from the exact revoked session row before commit', async () => {
  const revokedSession = {
    id: '00000000-0000-4000-8000-000000000099',
    user_id: '00000000-0000-4000-8000-000000000098',
  }
  const { calls, database } = createLogoutDatabase({ revokedSession })
  const token = Buffer.alloc(32, 21).toString('base64url')
  const service = createAuthService({ integrityTransaction: database.withIntegrityTransaction })

  assert.equal(await service.logout(token), true)
  const revokeIndex = calls.findIndex(({ text }) => text.includes('UPDATE user_sessions'))
  const auditIndex = calls.findIndex(({ text }) => text.includes('INSERT INTO public.audit_logs'))
  const commitIndex = calls.findIndex(({ text }) => text === 'COMMIT')

  assert.ok(auditIndex > revokeIndex)
  assert.ok(commitIndex > auditIndex)
  assert.deepEqual(calls[auditIndex].values.slice(1, 6), [
    revokedSession.user_id,
    'auth.logout.succeeded',
    'user_session',
    revokedSession.id,
    null,
  ])
  assert.deepEqual(calls[revokeIndex].values, [digestSessionToken(token)])
  assert.equal(calls.at(-1).text, 'release')
})

test('malformed, unknown, expired, idle-expired, and revoked sessions produce no logout audit', async () => {
  const validFormatToken = Buffer.alloc(32, 23).toString('base64url')

  assert.equal(await createAuthService().logout('malformed'), 0)

  for (const invalidState of ['unknown', 'absolute-expired', 'idle-expired', 'already-revoked']) {
    const { calls, database } = createLogoutDatabase({ revokedSession: null })
    const service = createAuthService({ integrityTransaction: database.withIntegrityTransaction })

    assert.equal(await service.logout(validFormatToken), false, invalidState)
    assert.equal(calls.filter(({ text }) => text.includes('INSERT INTO public.audit_logs')).length, 0)
    assert.equal(calls.filter(({ text }) => text.includes('UPDATE user_sessions')).length, 1)
    assert.equal(calls.filter(({ text }) => text === 'COMMIT').length, 1)
    assert.equal(calls.at(-1).text, 'release')
  }
})

test('repeated logout is idempotent and emits no duplicate event', async () => {
  const { calls, database } = createLogoutDatabase({
    revokedSession: { id: sessionId, user_id: userId },
  })
  const token = Buffer.alloc(32, 25).toString('base64url')
  const service = createAuthService({ integrityTransaction: database.withIntegrityTransaction })

  assert.equal(await service.logout(token), true)
  assert.equal(await service.logout(token), false)
  assert.equal(calls.filter(({ text }) => text.includes('INSERT INTO public.audit_logs')).length, 1)
  assert.equal(calls.filter(({ text }) => text === 'COMMIT').length, 2)
})

test('rolls back logout revocation when its audit insert fails', async () => {
  const { calls, database } = createLogoutDatabase({
    revokedSession: { id: sessionId, user_id: userId },
    failAudit: true,
  })
  const token = Buffer.alloc(32, 27).toString('base64url')
  const service = createAuthService({ integrityTransaction: database.withIntegrityTransaction })

  await assert.rejects(service.logout(token), { code: 'DATABASE_OPERATION_FAILED' })

  assert.equal(calls.filter(({ text }) => text.includes('UPDATE user_sessions')).length, 1)
  assert.equal(calls.some(({ text }) => text === 'COMMIT'), false)
  assert.equal(calls.filter(({ text }) => text === 'ROLLBACK').length, 1)
  assert.equal(calls.at(-1).text, 'release')
})
