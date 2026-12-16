import { randomUUID } from 'node:crypto'
import { withIntegrityTransaction, withReadOnlyTransaction } from '../database/connection.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { createSiteRepository } from '../repositories/siteRepository.js'
import { AppError } from '../utils/AppError.js'
import { writeAuditEvent } from './auditWriter.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function toSafeSite(row) {
  return Object.freeze({
    id: row.id,
    code: row.code,
    displayName: row.display_name,
    address: row.address,
    timezone: row.timezone,
    siteType: row.site_type,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })
}

export function createSiteService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  makeSiteId = randomUUID,
} = {}) {
  function requireInventoryWriter(actorContext) {
    if (!isTrustedActor(actorContext)) {
      throw new AppError('Authentication is required', {
        statusCode: 401,
        code: 'AUTHENTICATION_REQUIRED',
      })
    }
    if (!['admin', 'network-engineer'].includes(actorContext.role)) {
      throw new AppError('The requested operation is not permitted', {
        statusCode: 403,
        code: 'FORBIDDEN',
      })
    }
  }

  function requireAdmin(actorContext) {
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

  function invalidInput(message, code = 'INVALID_SITE_INPUT') {
    return new AppError(message, { statusCode: 422, code })
  }

  function assertInputObject(value, allowedKeys) {
    if (
      !value
      || typeof value !== 'object'
      || Array.isArray(value)
      || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
      || Reflect.ownKeys(value).some((key) => typeof key !== 'string' || !allowedKeys.has(key))
    ) {
      throw invalidInput('Request contains unsupported fields.')
    }
  }

  function notFoundSite() {
    return new AppError('Site was not found', {
      statusCode: 404,
      code: 'SITE_NOT_FOUND',
    })
  }

  function invalidSiteId() {
    return new AppError('Site ID is invalid', {
      statusCode: 422,
      code: 'INVALID_SITE_ID',
    })
  }

  async function listSites() {
    const rows = await readOnlyTransaction((transaction) =>
      createSiteRepository(transaction).listSites())
    return Object.freeze(rows.map(toSafeSite))
  }

  async function listSitesPage(options) {
    const result = await readOnlyTransaction((transaction) =>
      createSiteRepository(transaction).listSitesPage(options))
    return {
      items: Object.freeze(result.rows.map(toSafeSite)),
      total: result.total,
    }
  }

  async function getSite(siteId) {
    if (typeof siteId !== 'string' || !UUID_PATTERN.test(siteId)) {
      throw new AppError('Site ID is invalid', {
        statusCode: 422,
        code: 'INVALID_SITE_ID',
      })
    }

    const row = await readOnlyTransaction((transaction) =>
      createSiteRepository(transaction).findSiteById(siteId))
    if (!row) {
      throw new AppError('Site was not found', {
        statusCode: 404,
        code: 'SITE_NOT_FOUND',
      })
    }
    return toSafeSite(row)
  }

  async function createSite(input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    const allowedKeys = new Set([
      'code',
      'displayName',
      'address',
      'timezone',
      'siteType',
    ])
    assertInputObject(input, allowedKeys)

    if (typeof input.code !== 'string' || !input.code.trim()) {
      throw invalidInput('Site code is required.', 'INVALID_SITE_CODE')
    }
    if (typeof input.displayName !== 'string' || !input.displayName.trim()) {
      throw invalidInput('Site display name is required.', 'INVALID_SITE_DISPLAY_NAME')
    }

    for (const field of ['address', 'timezone', 'siteType']) {
      if (Object.hasOwn(input, field) && input[field] !== null && typeof input[field] !== 'string') {
        throw invalidInput(`Site ${field} must be a string or null.`, `INVALID_SITE_${field.toUpperCase()}`)
      }
    }

    const id = makeSiteId()
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      throw new TypeError('Site ID generator returned an invalid ID')
    }

    return integrityTransaction(async (transaction) => {
      const repository = createSiteRepository(transaction)
      const created = await repository.createSite({
        id,
        code: input.code,
        displayName: input.displayName.trim(),
        address: input.address ?? null,
        timezone: input.timezone ?? null,
        siteType: input.siteType ?? null,
      })
      if (!created) {
        throw new AppError('A Site with this code already exists.', {
          statusCode: 409,
          code: 'SITE_CODE_CONFLICT',
        })
      }

      await writeAudit(transaction, {
        type: 'site.created',
        actorUserId: actorContext.userId,
        resourceId: id,
        requestId,
      })
      return toSafeSite(created)
    })
  }

  async function updateSite(siteId, input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    if (typeof siteId !== 'string' || !UUID_PATTERN.test(siteId)) throw invalidSiteId()
    assertInputObject(input, new Set(['displayName']))
    if (typeof input.displayName !== 'string' || !input.displayName.trim()) {
      throw invalidInput('Site display name is required.', 'INVALID_SITE_DISPLAY_NAME')
    }

    return integrityTransaction(async (transaction) => {
      const repository = createSiteRepository(transaction)
      const updated = await repository.updateSiteDisplayName(siteId, input.displayName.trim())
      if (updated) {
        await writeAudit(transaction, {
          type: 'site.updated',
          actorUserId: actorContext.userId,
          resourceId: siteId,
          requestId,
        })
        return toSafeSite(updated)
      }

      const current = await repository.findSiteById(siteId)
      if (!current) throw notFoundSite()
      return toSafeSite(current)
    })
  }

  async function deactivateSite(siteId, actorContext, requestId = null) {
    requireAdmin(actorContext)
    if (typeof siteId !== 'string' || !UUID_PATTERN.test(siteId)) throw invalidSiteId()

    return integrityTransaction(async (transaction) => {
      const repository = createSiteRepository(transaction)
      await repository.findSiteForUpdate(siteId)
      const deactivated = await repository.deactivateSite(siteId)
      if (deactivated) {
        await writeAudit(transaction, {
          type: 'site.deactivated',
          actorUserId: actorContext.userId,
          resourceId: siteId,
          requestId,
        })
        return toSafeSite(deactivated)
      }

      const current = await repository.findSiteById(siteId)
      if (!current) throw notFoundSite()
      return toSafeSite(current)
    })
  }

  return Object.freeze({
    listSites,
    listSitesPage,
    getSite,
    createSite,
    updateSite,
    deactivateSite,
  })
}

export const siteService = createSiteService()
