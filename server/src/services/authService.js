import argon2 from 'argon2'
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import {
  canonicalizeEmail,
  createSessionToken,
  digestSessionToken,
  passwordPolicyError,
} from '../utils/authentication.js'
import { withIntegrityTransaction, withReadOnlyTransaction } from '../database/connection.js'
import { createAuthRepository } from '../repositories/authRepository.js'
import { writeAuditEvent, writeAuditEventBestEffort } from './auditWriter.js'
import { AppError } from '../utils/AppError.js'
import {
  logAuditWriteFailure,
  logDatabaseError,
  logPasswordVerificationError,
} from '../utils/logger.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { hashPassword } from './passwordHashing.js'
import { config } from '../config/env.js'
import { createLoginRateLimitRepository } from '../repositories/loginRateLimitRepository.js'

export { hashPassword }

const INVALID_CREDENTIALS = Object.freeze({
  statusCode: 401,
  code: 'INVALID_CREDENTIALS',
  message: 'Invalid email or password',
})
const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const LOGIN_RATE_LIMIT_CONTEXT = 'obk-netops/login-account-rate-limit/v1\0'

function invalidCredentials() {
  return new AppError(INVALID_CREDENTIALS.message, INVALID_CREDENTIALS)
}

function loginRateLimitUnavailable(cause) {
  return new AppError('Authentication is temporarily unavailable', {
    statusCode: 503,
    code: 'LOGIN_RATE_LIMIT_UNAVAILABLE',
    cause,
  })
}

function loginRateLimited(retryAfterSeconds) {
  return new AppError(INVALID_CREDENTIALS.message, {
    statusCode: 429,
    code: 'LOGIN_RATE_LIMITED',
    retryAfterSeconds,
  })
}

export async function revokeAllSessionsForUserWithRepository(
  repository,
  userId,
  actorContext,
  requestId = null,
  { isTrustedActor = isTrustedAuthContext } = {},
) {
  if (!isTrustedActor(actorContext)) {
    throw new TypeError('Session revocation requires a trusted authenticated actor')
  }

  const revokedCount = await createAuthRepository(repository).revokeAllSessionsForUser(userId)
  if (revokedCount > 0) {
    await writeAuditEvent(repository, {
      type: 'auth.sessions.revoked',
      actorUserId: actorContext.userId,
      resourceId: userId,
      requestId,
    })
  }
  return revokedCount
}

export async function revokeAllSessionsWithinTransaction(
  transaction,
  userId,
  actorContext,
  requestId = null,
  { beforeRevoke, isTrustedActor = isTrustedAuthContext } = {},
) {
  if (!isTrustedActor(actorContext)) {
    throw new TypeError('Session revocation requires a trusted authenticated actor')
  }

  return transaction.withCredentialUserLocks([userId], async (repository) => {
    if (beforeRevoke) await beforeRevoke(repository)
    return revokeAllSessionsForUserWithRepository(
      repository,
      userId,
      actorContext,
      requestId,
      { isTrustedActor },
    )
  })
}

export function createAuthService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  rateLimitTransaction = integrityTransaction,
  rateLimitReadOnlyTransaction = readOnlyTransaction,
  hash = hashPassword,
  verify = (passwordHash, password) => argon2.verify(passwordHash, password),
  makeSessionToken = createSessionToken,
  makeSessionId = randomUUID,
  rateLimitHmacKey = config.loginRateLimitHmacKey,
  previousRateLimitHmacKey = config.loginRateLimitPreviousHmacKey,
  onPasswordVerificationError = logPasswordVerificationError,
  onAuditFailure = logAuditWriteFailure,
  onRateLimitStoreError = logDatabaseError,
} = {}) {
  let dummyHashPromise

  function getDummyHash() {
    if (!dummyHashPromise) {
      const dummyPassword = randomBytes(32).toString('base64url')
      dummyHashPromise = hash(dummyPassword)
    }
    return dummyHashPromise
  }

  async function verifyWithoutLeaking(passwordHash, password) {
    try {
      return await verify(passwordHash, password)
    } catch (error) {
      onPasswordVerificationError(error)
      if (passwordHash !== await getDummyHash()) {
        await verify(await getDummyHash(), password)
      }
      return false
    }
  }

  function getRateLimitKeys() {
    const keyValues = [rateLimitHmacKey, previousRateLimitHmacKey].filter(Boolean)
    if (
      keyValues.length === 0
      || keyValues.some((key) => typeof key !== 'string' || !/^[a-f0-9]{64}$/i.test(key))
      || new Set(keyValues.map((key) => key.toLowerCase())).size !== keyValues.length
    ) {
      throw loginRateLimitUnavailable()
    }

    return keyValues.map((key) => {
      const keyBytes = Buffer.from(key, 'hex')
      return {
        keyBytes,
        keyId: createHash('sha256').update(keyBytes).digest(),
      }
    })
  }

  function getAccountDigests(emailInput, keys) {
    const canonicalEmail = canonicalizeEmail(emailInput)
    const accountIdentifier = canonicalEmail
      ?? (typeof emailInput === 'string' ? emailInput.trim().toLowerCase() : '')
    return keys.map(({ keyBytes, keyId }) => ({
      keyId,
      digest: createHmac('sha256', keyBytes)
        .update(LOGIN_RATE_LIMIT_CONTEXT)
        .update(accountIdentifier)
        .digest(),
    }))
  }

  async function withRateLimitTransaction(operation) {
    try {
      return await rateLimitTransaction((transaction) =>
        operation(createLoginRateLimitRepository(transaction, onRateLimitStoreError)))
    } catch (error) {
      if (error?.code === 'LOGIN_RATE_LIMIT_UNAVAILABLE') throw error
      try {
        onRateLimitStoreError({ event: 'login_rate_limit_transaction_failed', error })
      } catch {
        // A logging failure must not make an unavailable limiter fail open.
      }
      throw loginRateLimitUnavailable(error)
    }
  }

  async function withRateLimitReadOnlyTransaction(operation) {
    try {
      return await rateLimitReadOnlyTransaction((transaction) =>
        operation(createLoginRateLimitRepository(transaction, onRateLimitStoreError)))
    } catch (error) {
      if (error?.code === 'LOGIN_RATE_LIMIT_UNAVAILABLE') throw error
      try {
        onRateLimitStoreError({ event: 'login_rate_limit_read_failed', error })
      } catch {
        // A logging failure must not make an unavailable limiter fail open.
      }
      throw loginRateLimitUnavailable(error)
    }
  }

  async function recordFailedLogin(accountDigests, requestId) {
    const retryAfterSeconds = await withRateLimitTransaction((repository) =>
      repository.recordFailure(accountDigests))
    await writeAuditEventBestEffort(integrityTransaction, {
      type: 'auth.login.failed',
      actorUserId: null,
      resourceId: null,
      requestId,
    }, onAuditFailure)
    if (retryAfterSeconds > 0) throw loginRateLimited(retryAfterSeconds)
    throw invalidCredentials()
  }

  async function login({ email: emailInput, password, requestId = null }) {
    if (typeof password !== 'string') throw invalidCredentials()

    const keys = getRateLimitKeys()
    const accountDigests = getAccountDigests(emailInput, keys)
    const retryAfterSeconds = await withRateLimitReadOnlyTransaction((repository) =>
      repository.assertCompatibleKeys(keys.map(({ keyId }) => keyId))
        .then(() => repository.getRetryAfter(accountDigests)))
    if (retryAfterSeconds > 0) {
      await writeAuditEventBestEffort(integrityTransaction, {
        type: 'auth.login.failed',
        actorUserId: null,
        resourceId: null,
        requestId,
      }, onAuditFailure)
      throw loginRateLimited(retryAfterSeconds)
    }

    const email = canonicalizeEmail(emailInput)
    const credential = email
      ? await readOnlyTransaction((client) =>
        createAuthRepository(client).findCredentialByCanonicalEmail(email))
      : null
    const activeCredential = credential?.status === 'active'
    const passwordHash = activeCredential ? credential.password_hash : await getDummyHash()
    const verified = await verifyWithoutLeaking(passwordHash, password)

    if (!activeCredential || !verified || passwordPolicyError(password)) {
      return recordFailedLogin(accountDigests, requestId)
    }

    const token = makeSessionToken()
    const tokenDigest = digestSessionToken(token)
    if (!tokenDigest) throw new Error('Session token generator returned an invalid token')

    let session
    try {
      session = await integrityTransaction((transaction) =>
        transaction.withCredentialUserLocks([credential.user_id], async (repository) => {
          const authRepository = createAuthRepository(repository)
          const currentCredential = await authRepository.findCredentialByUserId(credential.user_id)
          if (
            currentCredential?.status !== 'active'
            || currentCredential.password_hash !== credential.password_hash
          ) {
            throw invalidCredentials()
          }

          const createdSession = await authRepository.createSession({
            id: makeSessionId(),
            userId: credential.user_id,
            tokenDigest,
          })
          if (!createdSession) return null

          await writeAuditEvent(repository, {
            type: 'auth.login.succeeded',
            actorUserId: credential.user_id,
            resourceId: credential.user_id,
            requestId,
          })
          await createLoginRateLimitRepository(repository, onRateLimitStoreError)
            .clear(accountDigests)
          return createdSession
        }))
    } catch (error) {
      if (error?.code === INVALID_CREDENTIALS.code) {
        return recordFailedLogin(accountDigests, requestId)
      }
      throw error
    }
    if (!session) throw new AppError('Session could not be created', {
      statusCode: 503,
      code: 'SESSION_UNAVAILABLE',
    })

    return Object.freeze({ userId: credential.user_id, token })
  }

  async function validateSession(token) {
    const tokenDigest = digestSessionToken(token)
    if (!tokenDigest) return null

    return integrityTransaction((transaction) =>
      createAuthRepository(transaction).touchSession(tokenDigest))
  }

  function requireSessionActor(actorContext) {
    if (
      !isTrustedAuthContext(actorContext)
      || typeof actorContext.sessionId !== 'string'
      || !UUID_PATTERN.test(actorContext.sessionId)
    ) {
      throw new TypeError('Session management requires a trusted authenticated session')
    }
  }

  async function listSessions(actorContext) {
    requireSessionActor(actorContext)
    return readOnlyTransaction((transaction) =>
      createAuthRepository(transaction).listActiveSessionsForUser({
        userId: actorContext.userId,
        currentSessionId: actorContext.sessionId,
      }))
  }

  async function revokeOtherSession(sessionId, actorContext, requestId = null) {
    requireSessionActor(actorContext)
    if (typeof sessionId !== 'string' || !UUID_PATTERN.test(sessionId)) {
      throw new AppError('Session was not found', {
        statusCode: 404,
        code: 'SESSION_NOT_FOUND',
      })
    }

    return integrityTransaction((transaction) =>
      transaction.withCredentialUserLocks([actorContext.userId], async (repository) => {
        const revoked = await createAuthRepository(repository).revokeOtherSession({
          userId: actorContext.userId,
          currentSessionId: actorContext.sessionId,
          sessionId,
        })
        if (!revoked) {
          throw new AppError('Session was not found', {
            statusCode: 404,
            code: 'SESSION_NOT_FOUND',
          })
        }
        await writeAuditEvent(repository, {
          type: 'auth.sessions.revoked',
          actorUserId: actorContext.userId,
          resourceId: actorContext.userId,
          requestId,
        })
        return true
      }))
  }

  async function revokeOtherSessions(actorContext, requestId = null) {
    requireSessionActor(actorContext)
    return integrityTransaction((transaction) =>
      transaction.withCredentialUserLocks([actorContext.userId], async (repository) => {
        const revokedCount = await createAuthRepository(repository).revokeOtherSessions({
          userId: actorContext.userId,
          currentSessionId: actorContext.sessionId,
        })
        if (revokedCount > 0) {
          await writeAuditEvent(repository, {
            type: 'auth.sessions.revoked',
            actorUserId: actorContext.userId,
            resourceId: actorContext.userId,
            requestId,
          })
        }
        return revokedCount
      }))
  }

  async function logout(token, requestId = null) {
    const tokenDigest = digestSessionToken(token)
    if (!tokenDigest) return 0

    return integrityTransaction(async (transaction) => {
      const session = await createAuthRepository(transaction).revokeSessionByDigest(tokenDigest)
      if (!session) return false

      await writeAuditEvent(transaction, {
        type: 'auth.logout.succeeded',
        actorUserId: session.user_id,
        resourceId: session.id,
        requestId,
      })
      return true
    })
  }

  async function revokeAllSessionsForUser(userId, actorContext, requestId = null) {
    if (!isTrustedAuthContext(actorContext)) {
      throw new TypeError('Session revocation requires a trusted authenticated actor')
    }

    return integrityTransaction((transaction) =>
      revokeAllSessionsWithinTransaction(transaction, userId, actorContext, requestId))
  }

  async function replacePasswordAndRevokeSessions(
    userId,
    password,
    actorContext,
    requestId = null,
  ) {
    if (!isTrustedAuthContext(actorContext)) {
      throw new TypeError('Password changes require a trusted authenticated actor')
    }

    const passwordHash = await hash(password)

    return integrityTransaction((transaction) =>
      transaction.withCredentialUserLocks([userId], async (repository) => {
        const authRepository = createAuthRepository(repository)
        const updated = await authRepository.updatePassword({ userId, passwordHash })
        if (!updated) {
          throw new AppError('User credential was not found', {
            statusCode: 404,
            code: 'CREDENTIAL_NOT_FOUND',
          })
        }
        const revokedCount = await authRepository.revokeAllSessionsForUser(userId)
        await writeAuditEvent(repository, {
          type: 'auth.password.changed',
          actorUserId: actorContext.userId,
          resourceId: userId,
          requestId,
        })
        if (revokedCount > 0) {
          await writeAuditEvent(repository, {
            type: 'auth.sessions.revoked',
            actorUserId: actorContext.userId,
            resourceId: userId,
            requestId,
          })
        }
        return revokedCount
      }))
  }

  return Object.freeze({
    login,
    validateSession,
    listSessions,
    revokeOtherSession,
    revokeOtherSessions,
    logout,
    revokeAllSessionsForUser,
    replacePasswordAndRevokeSessions,
    revokeAllSessionsForUserWithRepository,
    revokeAllSessionsWithinTransaction,
  })
}

export const authService = createAuthService()
