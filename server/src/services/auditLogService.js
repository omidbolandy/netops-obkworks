import { withReadOnlyTransaction } from '../database/connection.js'
import { AUDIT_ACTIONS } from '../repositories/auditRepository.js'
import { createAuditLogRepository } from '../repositories/auditLogRepository.js'
import { AppError } from '../utils/AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const DEFAULT_PAGE_SIZE = 50
const MAX_PAGE_SIZE = 100
const SUPPORTED_AUDIT_ACTIONS = new Set(AUDIT_ACTIONS)

function toSafeAuditLog(row) {
  return Object.freeze({
    id: row.id,
    occurredAt: row.occurred_at,
    actorUserId: row.actor_user_id,
    actorLabel: row.actor_label,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    requestId: row.request_id,
    summary: row.summary,
  })
}

function validateTimestamp(value, field) {
  const parts = typeof value === 'string'
    ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|([+-])(\d{2}):(\d{2}))$/.exec(value)
    : null
  const year = parts ? Number(parts[1]) : 0
  const month = parts ? Number(parts[2]) : 0
  const day = parts ? Number(parts[3]) : 0
  const hour = parts ? Number(parts[4]) : 0
  const minute = parts ? Number(parts[5]) : 0
  const second = parts ? Number(parts[6]) : 0
  const offsetHour = parts?.[8] ? Number(parts[8]) : 0
  const offsetMinute = parts?.[9] ? Number(parts[9]) : 0
  const daysInMonth = month >= 1 && month <= 12
    ? new Date(Date.UTC(year, month, 0)).getUTCDate()
    : 0

  if (
    !parts
    || day < 1
    || day > daysInMonth
    || hour > 23
    || minute > 59
    || second > 59
    || offsetHour > 23
    || offsetMinute > 59
    || !Number.isFinite(Date.parse(value))
  ) {
    throw new AppError(`${field} must be a valid ISO-8601 timestamp`, {
      statusCode: 422,
      code: 'INVALID_AUDIT_FILTER',
    })
  }
  return new Date(value)
}

export function createAuditLogService({
  readOnlyTransaction = withReadOnlyTransaction,
} = {}) {
  async function listAuditLogs(filters = {}) {
    const {
      limit = DEFAULT_PAGE_SIZE,
      offset = 0,
      action,
      actorUserId,
      targetUserId,
      from,
      to,
    } = filters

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
    if (action !== undefined && !SUPPORTED_AUDIT_ACTIONS.has(action)) {
      throw new AppError('Audit action filter is invalid', {
        statusCode: 422,
        code: 'INVALID_AUDIT_FILTER',
      })
    }
    if (actorUserId !== undefined && !UUID_PATTERN.test(actorUserId)) {
      throw new AppError('Actor User ID filter is invalid', {
        statusCode: 422,
        code: 'INVALID_AUDIT_FILTER',
      })
    }
    if (targetUserId !== undefined && !UUID_PATTERN.test(targetUserId)) {
      throw new AppError('Target User ID filter is invalid', {
        statusCode: 422,
        code: 'INVALID_AUDIT_FILTER',
      })
    }

    const parsedFrom = from === undefined ? undefined : validateTimestamp(from, 'from')
    const parsedTo = to === undefined ? undefined : validateTimestamp(to, 'to')
    if (parsedFrom && parsedTo && parsedFrom > parsedTo) {
      throw new AppError('The from timestamp must not be later than to', {
        statusCode: 422,
        code: 'INVALID_AUDIT_FILTER',
      })
    }

    return readOnlyTransaction(async (transaction) => {
      const rows = await createAuditLogRepository(transaction).listAuditLogs({
        limit,
        offset,
        action,
        actorUserId,
        targetUserId,
        from: parsedFrom,
        to: parsedTo,
      })
      const hasMore = rows.length > limit
      return Object.freeze({
        auditLogs: Object.freeze(rows.slice(0, limit).map(toSafeAuditLog)),
        pagination: Object.freeze({ limit, offset, hasMore }),
      })
    })
  }

  async function getAuditLog(auditLogId) {
    if (typeof auditLogId !== 'string' || !UUID_PATTERN.test(auditLogId)) {
      throw new AppError('Audit Log ID is invalid', {
        statusCode: 422,
        code: 'INVALID_AUDIT_LOG_ID',
      })
    }

    const row = await readOnlyTransaction((transaction) =>
      createAuditLogRepository(transaction).findAuditLogById(auditLogId))
    if (!row) {
      throw new AppError('Audit Log was not found', {
        statusCode: 404,
        code: 'AUDIT_LOG_NOT_FOUND',
      })
    }
    return toSafeAuditLog(row)
  }

  return Object.freeze({ listAuditLogs, getAuditLog })
}

export const auditLogService = createAuditLogService()
