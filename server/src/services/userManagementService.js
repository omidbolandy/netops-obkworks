import { randomUUID } from 'node:crypto'
import { withIntegrityTransaction, withReadOnlyTransaction } from '../database/connection.js'
import { createUserManagementRepository } from '../repositories/userManagementRepository.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { canonicalizeEmail } from '../utils/authentication.js'
import { AppError } from '../utils/AppError.js'
import { authService, hashPassword } from './authService.js'
import { writeAuditEvent } from './auditWriter.js'

const USER_ID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 100
const ROLE_CODES = new Set(['admin', 'network-engineer', 'viewer'])

function toSafeUser(row) {
  return Object.freeze({
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    roleCode: row.role_code,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })
}

function invalidUserId() {
  return new AppError('User ID is invalid', {
    statusCode: 422,
    code: 'INVALID_USER_ID',
  })
}

export function createUserManagementService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  hash = hashPassword,
  makeUserId = randomUUID,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  resetPassword = (userId, password, actorContext, requestId) =>
    authService.replacePasswordAndRevokeSessions(userId, password, actorContext, requestId),
} = {}) {
  function requireAdminActor(actorContext) {
    if (!isTrustedActor(actorContext)) {
      throw new AppError('Authentication is required', {
        statusCode: 401,
        code: 'AUTHENTICATION_REQUIRED',
      })
    }
    if (actorContext.role !== 'admin') {
      throw new AppError('The requested operation is not permitted', {
        statusCode: 403,
        code: 'FORBIDDEN',
      })
    }
  }

  function invalidInput(message, code) {
    return new AppError(message, { statusCode: 422, code })
  }

  function notFoundUser() {
    return new AppError('User was not found', {
      statusCode: 404,
      code: 'USER_NOT_FOUND',
    })
  }

  function roleUnavailable() {
    return new AppError('The requested Role is unavailable', {
      statusCode: 409,
      code: 'ROLE_NOT_FOUND',
    })
  }

  function assertInputObject(value, allowedKeys, code) {
    if (
      !value
      || typeof value !== 'object'
      || Array.isArray(value)
      || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
      || Reflect.ownKeys(value).some((key) => typeof key !== 'string' || !allowedKeys.has(key))
    ) {
      throw invalidInput('Request contains unsupported fields.', code)
    }
  }

  async function listUsers({ limit = DEFAULT_PAGE_SIZE, offset = 0 } = {}) {
    if (
      !Number.isSafeInteger(limit)
      || limit < 1
      || limit > MAX_PAGE_SIZE
      || !Number.isSafeInteger(offset)
      || offset < 0
    ) {
      throw new AppError('Pagination values are invalid', {
        statusCode: 422,
        code: 'INVALID_PAGINATION',
      })
    }

    return readOnlyTransaction(async (transaction) => {
      const rows = await createUserManagementRepository(transaction).listUsers({ limit, offset })
      const hasMore = rows.length > limit
      const users = rows.slice(0, limit).map(toSafeUser)
      return Object.freeze({
        users: Object.freeze(users),
        pagination: Object.freeze({ limit, offset, hasMore }),
      })
    })
  }

  async function getUser(userId) {
    if (typeof userId !== 'string' || !USER_ID_PATTERN.test(userId)) {
      throw invalidUserId()
    }

    const row = await readOnlyTransaction((transaction) =>
      createUserManagementRepository(transaction).findUserById(userId))
    if (!row) {
      throw new AppError('User was not found', {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
      })
    }

    return toSafeUser(row)
  }

  async function createUser(input, actorContext, requestId = null) {
    requireAdminActor(actorContext)
    assertInputObject(input, new Set(['email', 'displayName', 'roleCode', 'password']), 'INVALID_USER_INPUT')
    const {
      email: emailInput,
      displayName: displayNameInput,
      roleCode,
      password,
    } = input
    const email = canonicalizeEmail(emailInput)
    if (!email) throw invalidInput('Enter a valid email address.', 'INVALID_USER_EMAIL')

    const displayName = typeof displayNameInput === 'string' ? displayNameInput.trim() : ''
    if (!displayName) {
      throw invalidInput('Display Name is required.', 'INVALID_DISPLAY_NAME')
    }
    if (typeof roleCode !== 'string' || !ROLE_CODES.has(roleCode)) {
      throw invalidInput('Role code is invalid.', 'INVALID_ROLE_CODE')
    }

    const passwordHash = await hash(password)
    const userId = makeUserId()
    if (typeof userId !== 'string' || !USER_ID_PATTERN.test(userId)) {
      throw new TypeError('User ID generator returned an invalid ID')
    }

    return integrityTransaction(async (transaction) => {
      const repository = createUserManagementRepository(transaction)
      if (await repository.emailExists(email)) {
        throw new AppError('A User with this Email already exists', {
          statusCode: 409,
          code: 'USER_EMAIL_CONFLICT',
        })
      }

      const role = await repository.findRoleByCode(roleCode)
      if (!role) throw roleUnavailable()

      await repository.createUser({
        id: userId,
        email,
        displayName,
        roleId: role.id,
      })

      return transaction.withCredentialUserLocks([userId], async (lockedRepository) => {
        const userRepository = createUserManagementRepository(lockedRepository)
        await userRepository.createCredential({ userId, passwordHash })
        await writeAudit(lockedRepository, {
          type: 'user.created',
          actorUserId: actorContext.userId,
          resourceId: userId,
          requestId,
        })
        const createdUser = await userRepository.findUserById(userId)
        if (!createdUser) throw notFoundUser()
        return toSafeUser(createdUser)
      })
    })
  }

  async function updateUserProfile(userId, input, actorContext, requestId = null) {
    requireAdminActor(actorContext)
    assertInputObject(input, new Set(['displayName']), 'INVALID_PROFILE_INPUT')
    const { displayName: displayNameInput } = input
    if (typeof userId !== 'string' || !USER_ID_PATTERN.test(userId)) {
      throw invalidUserId()
    }
    const displayName = typeof displayNameInput === 'string' ? displayNameInput.trim() : ''
    if (!displayName) {
      throw invalidInput('Display Name is required.', 'INVALID_DISPLAY_NAME')
    }

    return integrityTransaction((transaction) =>
      transaction.withCredentialUserLocks([userId], async (lockedRepository) => {
        const repository = createUserManagementRepository(lockedRepository)
        const currentUser = await repository.findUserById(userId)
        if (!currentUser) throw notFoundUser()
        if (currentUser.display_name === displayName) return toSafeUser(currentUser)

        const updated = await repository.updateDisplayName(userId, displayName)
        if (!updated) throw notFoundUser()
        await writeAudit(lockedRepository, {
          type: 'user.profile_updated',
          actorUserId: actorContext.userId,
          resourceId: userId,
          requestId,
        })
        const updatedUser = await repository.findUserById(userId)
        if (!updatedUser) throw notFoundUser()
        return toSafeUser(updatedUser)
      }))
  }

  async function changeUserRole(userId, roleCode, actorContext, requestId = null) {
    requireAdminActor(actorContext)
    if (typeof userId !== 'string' || !USER_ID_PATTERN.test(userId)) {
      throw invalidUserId()
    }
    if (typeof roleCode !== 'string' || !ROLE_CODES.has(roleCode)) {
      throw invalidInput('Role code is invalid.', 'INVALID_ROLE_CODE')
    }

    return integrityTransaction((transaction) =>
      transaction.withCredentialUserLocks([userId], async (lockedRepository) => {
        const repository = createUserManagementRepository(lockedRepository)
        const currentUser = await repository.findRoleForUser(userId)
        if (!currentUser) throw notFoundUser()
        if (currentUser.role_code === roleCode) {
          const unchangedUser = await repository.findUserById(userId)
          if (!unchangedUser) throw notFoundUser()
          return toSafeUser(unchangedUser)
        }

        const nextRole = await repository.findRoleByCode(roleCode)
        if (!nextRole) throw roleUnavailable()

        if (currentUser.role_code === 'admin' && roleCode !== 'admin') {
          const adminCount = await repository.countAdmins()
          if (adminCount <= 1) {
            throw new AppError('The final Admin Role cannot be removed', {
              statusCode: 409,
              code: 'LAST_ADMIN_PROTECTED',
            })
          }
        }

        const updated = await repository.updateRole(userId, nextRole.id)
        if (!updated) throw notFoundUser()
        await writeAudit(lockedRepository, {
          type: 'user.role_changed',
          actorUserId: actorContext.userId,
          resourceId: userId,
          requestId,
          previousRoleCode: currentUser.role_code,
          newRoleCode: roleCode,
        })
        await authService.revokeAllSessionsForUserWithRepository(
          lockedRepository,
          userId,
          actorContext,
          requestId,
          { isTrustedActor },
        )
        const updatedUser = await repository.findUserById(userId)
        if (!updatedUser) throw notFoundUser()
        return toSafeUser(updatedUser)
      }))
  }

  async function revokeUserSessions(userId, actorContext, requestId = null) {
    requireAdminActor(actorContext)
    if (typeof userId !== 'string' || !USER_ID_PATTERN.test(userId)) {
      throw invalidUserId()
    }
    if (userId.toLowerCase() === actorContext.userId.toLowerCase()) {
      throw new AppError('Use self-service Session management for your own account', {
        statusCode: 403,
        code: 'SELF_SESSION_REVOCATION_NOT_ALLOWED',
      })
    }

    return integrityTransaction((transaction) =>
      authService.revokeAllSessionsWithinTransaction(transaction, userId, actorContext, requestId, {
        beforeRevoke: async (repository) => {
          const targetUser = await createUserManagementRepository(repository).findUserById(userId)
          if (!targetUser) throw notFoundUser()
        },
        isTrustedActor,
      }))
  }

  async function resetUserPassword(userId, newPassword, actorContext, requestId = null) {
    requireAdminActor(actorContext)
    if (typeof userId !== 'string' || !USER_ID_PATTERN.test(userId)) {
      throw invalidUserId()
    }
    if (userId.toLowerCase() === actorContext.userId.toLowerCase()) {
      throw new AppError('Use the self-service password change flow for your own account', {
        statusCode: 403,
        code: 'SELF_PASSWORD_RESET_NOT_ALLOWED',
      })
    }

    await resetPassword(userId, newPassword, actorContext, requestId)
  }

  return Object.freeze({
    listUsers,
    getUser,
    createUser,
    updateUserProfile,
    changeUserRole,
    revokeUserSessions,
    resetUserPassword,
  })
}

export const userManagementService = createUserManagementService()
