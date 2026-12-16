import { createAuditRepository } from '../repositories/auditRepository.js'
import { logAuditWriteFailure } from '../utils/logger.js'

const ID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export async function writeAuditEvent(transaction, event) {
  if (!transaction || typeof transaction.query !== 'function') {
    throw new TypeError('Audit writes require the caller transaction')
  }
  if (
    !event
    || event.type === 'auth.initial_admin_bootstrap'
    || (event.type === 'auth.login.failed'
      ? event.actorUserId !== null || event.resourceId !== null
      : typeof event.actorUserId !== 'string' || !ID_PATTERN.test(event.actorUserId))
  ) {
    throw new TypeError('Audit event actor or resource is invalid')
  }
  if (
    event.type === 'user.role_changed'
    && (
      !['admin', 'network-engineer', 'viewer'].includes(event.previousRoleCode)
      || !['admin', 'network-engineer', 'viewer'].includes(event.newRoleCode)
      || event.previousRoleCode === event.newRoleCode
    )
  ) {
    throw new TypeError('Role change audit data is invalid')
  }
  if (
    event.type !== 'user.role_changed'
    && event
    && (Object.hasOwn(event, 'previousRoleCode') || Object.hasOwn(event, 'newRoleCode'))
  ) {
    throw new TypeError('Role change fields are only valid for Role change events')
  }

  await createAuditRepository(transaction).insertAuditEvent(event)
}

export async function writeAuditEventBestEffort(
  transaction,
  event,
  onFailure = logAuditWriteFailure,
) {
  try {
    await transaction((client) => writeAuditEvent(client, event))
    return true
  } catch {
    try {
      onFailure(event.type)
    } catch {
      return false
    }
    return false
  }
}
