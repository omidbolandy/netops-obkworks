import { Router } from 'express'
import { userManagementController } from '../controllers/userManagementController.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError, ValidationError } from '../utils/AppError.js'

const USER_ID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const ALLOWED_QUERY_KEYS = new Set(['limit', 'offset'])
const ROLE_CODES = new Set(['admin', 'network-engineer', 'viewer'])

function requireJson(request, _response, next) {
  if (!request.is('application/json')) {
    next(new AppError('User management requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

function parseInteger(value, { minimum, maximum, defaultValue }) {
  if (value === undefined) return defaultValue
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)) return null

  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum
    ? parsed
    : null
}

function validateListQuery(query) {
  const issues = []
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    return { value: undefined, issues: [{ field: 'query', message: 'Must be an object' }] }
  }

  if (Object.keys(query).some((key) => !ALLOWED_QUERY_KEYS.has(key))) {
    issues.push({ field: 'query', message: 'Contains unsupported fields' })
  }

  const limit = parseInteger(query.limit, {
    minimum: 1,
    maximum: 100,
    defaultValue: 50,
  })
  const offset = parseInteger(query.offset, {
    minimum: 0,
    maximum: Number.MAX_SAFE_INTEGER,
    defaultValue: 0,
  })
  if (limit === null) issues.push({ field: 'limit', message: 'Must be an integer from 1 to 100' })
  if (offset === null) issues.push({ field: 'offset', message: 'Must be a non-negative integer' })

  return {
    value: issues.length ? undefined : { limit, offset },
    issues,
  }
}

function validateUserIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'userId')
    || typeof params.userId !== 'string'
    || !USER_ID_PATTERN.test(params.userId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'userId', message: 'Must be a valid User ID' }],
    }
  }

  return { value: { userId: params.userId }, issues: [] }
}

function validateCreateUserBody(body) {
  const allowed = new Set(['email', 'displayName', 'roleCode', 'password'])
  const issues = []
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { value: undefined, issues: [{ field: 'body', message: 'Must be an object' }] }
  }
  if (Object.keys(body).some((key) => !allowed.has(key))) {
    issues.push({ field: 'body', message: 'Contains unsupported fields' })
  }
  if (typeof body.email !== 'string') issues.push({ field: 'email', message: 'Must be a string' })
  if (typeof body.displayName !== 'string') {
    issues.push({ field: 'displayName', message: 'Must be a string' })
  }
  if (typeof body.roleCode !== 'string' || !ROLE_CODES.has(body.roleCode)) {
    issues.push({ field: 'roleCode', message: 'Must be an approved Role code' })
  }
  if (typeof body.password !== 'string') {
    issues.push({ field: 'password', message: 'Must be a string' })
  }
  return {
    value: issues.length
      ? undefined
      : {
        email: body.email,
        displayName: body.displayName,
        roleCode: body.roleCode,
        password: body.password,
      },
    issues,
  }
}

function validateProfileBody(body) {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).some((key) => key !== 'displayName')
    || typeof body.displayName !== 'string'
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Must contain only a string displayName' }],
    }
  }
  return { value: { displayName: body.displayName }, issues: [] }
}

function validateRoleBody(body) {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).some((key) => key !== 'roleCode')
    || typeof body.roleCode !== 'string'
    || !ROLE_CODES.has(body.roleCode)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Must contain only an approved roleCode' }],
    }
  }
  return { value: { roleCode: body.roleCode }, issues: [] }
}

function validatePasswordResetBody(body) {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).some((key) => key !== 'newPassword')
    || typeof body.newPassword !== 'string'
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Must contain only a string newPassword' }],
    }
  }
  return { value: { newPassword: body.newPassword }, issues: [] }
}

function validateEmptyBody(body) {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).length > 0
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Must be an empty object' }],
    }
  }
  return { value: {}, issues: [] }
}

function validateEmptyQuery(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query) || Object.keys(query).length > 0) {
    return {
      value: undefined,
      issues: [{ field: 'query', message: 'Must not contain query parameters' }],
    }
  }
  return { value: {}, issues: [] }
}

function requireEmptyJsonObject(request, _response, next) {
  const body = request.body
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).length > 0
  ) {
    next(new ValidationError([{
      source: 'body',
      field: 'body',
      message: 'Must be an empty object',
    }]))
    return
  }
  next()
}

const userManagementRoutes = Router()
const requireAdminRead = createAuthorize('users', 'read')
const requireAdminProvision = createAuthorize('users', 'provision')
const requireAdminUpdate = createAuthorize('users', 'update')
const requireAdminRoleAssignment = createAuthorize('roles', 'assign')
const requireAdminPasswordReset = createAuthorize('users', 'resetPassword')
const requireAdminSessionRevocation = createAuthorize('users', 'revokeSessions')

userManagementRoutes.get(
  '/',
  requireSession,
  requireAdminRead,
  validateRequest({ query: validateListQuery }),
  userManagementController.listUsers,
)
userManagementRoutes.get(
  '/:userId',
  requireSession,
  requireAdminRead,
  validateRequest({ params: validateUserIdParams }),
  userManagementController.getUser,
)
userManagementRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireAdminProvision,
  requireJson,
  validateRequest({ body: validateCreateUserBody }),
  userManagementController.createUser,
)
userManagementRoutes.patch(
  '/:userId',
  requireSession,
  requireCsrf,
  requireAdminUpdate,
  requireJson,
  validateRequest({ params: validateUserIdParams, body: validateProfileBody }),
  userManagementController.updateUserProfile,
)
userManagementRoutes.patch(
  '/:userId/role',
  requireSession,
  requireCsrf,
  requireAdminRoleAssignment,
  requireJson,
  validateRequest({ params: validateUserIdParams, body: validateRoleBody }),
  userManagementController.changeUserRole,
)
userManagementRoutes.patch(
  '/:userId/password',
  requireSession,
  requireCsrf,
  requireAdminPasswordReset,
  requireJson,
  validateRequest({ params: validateUserIdParams, body: validatePasswordResetBody }),
  userManagementController.resetUserPassword,
)
userManagementRoutes.post(
  '/:userId/revoke-sessions',
  requireSession,
  requireCsrf,
  requireAdminSessionRevocation,
  requireJson,
  requireEmptyJsonObject,
  validateRequest({
    params: validateUserIdParams,
    query: validateEmptyQuery,
    body: validateEmptyBody,
  }),
  userManagementController.revokeUserSessions,
)

export default userManagementRoutes
