import { Router } from 'express'
import { auditLogController } from '../controllers/auditLogController.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const ALLOWED_QUERY_KEYS = new Set([
  'limit',
  'offset',
  'action',
  'actorUserId',
  'targetUserId',
  'from',
  'to',
])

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

  for (const field of ['actorUserId', 'targetUserId']) {
    if (query[field] !== undefined && (
      typeof query[field] !== 'string' || !UUID_PATTERN.test(query[field])
    )) {
      issues.push({ field, message: 'Must be a valid UUID' })
    }
  }
  for (const field of ['action', 'from', 'to']) {
    if (query[field] !== undefined && (
      typeof query[field] !== 'string' || query[field].length === 0
    )) {
      issues.push({ field, message: 'Must be a non-empty string' })
    }
  }

  return {
    value: issues.length
      ? undefined
      : {
        limit,
        offset,
        ...(query.action !== undefined ? { action: query.action } : {}),
        ...(query.actorUserId !== undefined ? { actorUserId: query.actorUserId } : {}),
        ...(query.targetUserId !== undefined ? { targetUserId: query.targetUserId } : {}),
        ...(query.from !== undefined ? { from: query.from } : {}),
        ...(query.to !== undefined ? { to: query.to } : {}),
      },
    issues,
  }
}

function validateAuditLogIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'auditLogId')
    || typeof params.auditLogId !== 'string'
    || !UUID_PATTERN.test(params.auditLogId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'auditLogId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { auditLogId: params.auditLogId }, issues: [] }
}

const auditLogRoutes = Router()
const requireAdmin = createAuthorize('auditLogs', 'read')

auditLogRoutes.get(
  '/',
  requireSession,
  requireAdmin,
  validateRequest({ query: validateListQuery }),
  auditLogController.listAuditLogs,
)
auditLogRoutes.get(
  '/:auditLogId',
  requireSession,
  requireAdmin,
  validateRequest({ params: validateAuditLogIdParams }),
  auditLogController.getAuditLog,
)

export default auditLogRoutes
