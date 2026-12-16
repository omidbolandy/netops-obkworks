import { randomUUID } from 'node:crypto'
import { withIntegrityTransaction, withReadOnlyTransaction } from '../database/connection.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { createDeviceTypeRepository } from '../repositories/deviceTypeRepository.js'
import { AppError } from '../utils/AppError.js'
import { writeAuditEvent } from './auditWriter.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function toSafeDeviceType(row) {
  return Object.freeze({
    id: row.id,
    code: row.code,
    displayName: row.display_name,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })
}

export function createDeviceTypeService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  makeDeviceTypeId = randomUUID,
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

  function invalidInput(message, code = 'INVALID_DEVICE_TYPE_INPUT') {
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

  function notFoundDeviceType() {
    return new AppError('Device Type was not found', {
      statusCode: 404,
      code: 'DEVICE_TYPE_NOT_FOUND',
    })
  }

  function invalidDeviceTypeId() {
    return new AppError('Device Type ID is invalid', {
      statusCode: 422,
      code: 'INVALID_DEVICE_TYPE_ID',
    })
  }

  async function listDeviceTypes() {
    const rows = await readOnlyTransaction((transaction) =>
      createDeviceTypeRepository(transaction).listDeviceTypes())
    return Object.freeze(rows.map(toSafeDeviceType))
  }

  async function listDeviceTypesPage(options) {
    const result = await readOnlyTransaction((transaction) =>
      createDeviceTypeRepository(transaction).listDeviceTypesPage(options))
    return {
      items: Object.freeze(result.rows.map(toSafeDeviceType)),
      total: result.total,
    }
  }

  async function getDeviceType(deviceTypeId) {
    if (typeof deviceTypeId !== 'string' || !UUID_PATTERN.test(deviceTypeId)) {
      throw new AppError('Device Type ID is invalid', {
        statusCode: 422,
        code: 'INVALID_DEVICE_TYPE_ID',
      })
    }

    const row = await readOnlyTransaction((transaction) =>
      createDeviceTypeRepository(transaction).findDeviceTypeById(deviceTypeId))
    if (!row) {
      throw new AppError('Device Type was not found', {
        statusCode: 404,
        code: 'DEVICE_TYPE_NOT_FOUND',
      })
    }
    return toSafeDeviceType(row)
  }

  async function createDeviceType(input, actorContext, requestId = null) {
    requireAdminActor(actorContext)
    assertInputObject(input, new Set(['code', 'displayName']))

    const code = typeof input.code === 'string' ? input.code.trim() : ''
    const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : ''
    if (!code) throw invalidInput('Device Type code is required.', 'INVALID_DEVICE_TYPE_CODE')
    if (!displayName) {
      throw invalidInput('Device Type display name is required.', 'INVALID_DEVICE_TYPE_DISPLAY_NAME')
    }

    const id = makeDeviceTypeId()
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      throw new TypeError('Device Type ID generator returned an invalid ID')
    }

    return integrityTransaction(async (transaction) => {
      const repository = createDeviceTypeRepository(transaction)
      const created = await repository.createDeviceType({ id, code, displayName })
      if (!created) {
        throw new AppError('A Device Type with this code already exists.', {
          statusCode: 409,
          code: 'DEVICE_TYPE_CODE_CONFLICT',
        })
      }

      await writeAudit(transaction, {
        type: 'device_type.created',
        actorUserId: actorContext.userId,
        resourceId: id,
        requestId,
      })
      return toSafeDeviceType(created)
    })
  }

  async function updateDeviceType(deviceTypeId, input, actorContext, requestId = null) {
    requireAdminActor(actorContext)
    if (typeof deviceTypeId !== 'string' || !UUID_PATTERN.test(deviceTypeId)) {
      throw invalidDeviceTypeId()
    }
    assertInputObject(input, new Set(['displayName']))

    const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : ''
    if (!displayName) {
      throw invalidInput('Device Type display name is required.', 'INVALID_DEVICE_TYPE_DISPLAY_NAME')
    }

    return integrityTransaction(async (transaction) => {
      const repository = createDeviceTypeRepository(transaction)
      const updated = await repository.updateDeviceTypeDisplayName(deviceTypeId, displayName)
      if (updated) {
        await writeAudit(transaction, {
          type: 'device_type.updated',
          actorUserId: actorContext.userId,
          resourceId: deviceTypeId,
          requestId,
        })
        return toSafeDeviceType(updated)
      }

      const current = await repository.findDeviceTypeById(deviceTypeId)
      if (!current) throw notFoundDeviceType()
      return toSafeDeviceType(current)
    })
  }

  async function deactivateDeviceType(deviceTypeId, actorContext, requestId = null) {
    requireAdminActor(actorContext)
    if (typeof deviceTypeId !== 'string' || !UUID_PATTERN.test(deviceTypeId)) {
      throw invalidDeviceTypeId()
    }

    return integrityTransaction(async (transaction) => {
      const repository = createDeviceTypeRepository(transaction)
      const deactivated = await repository.deactivateDeviceType(deviceTypeId)
      if (deactivated) {
        await writeAudit(transaction, {
          type: 'device_type.deactivated',
          actorUserId: actorContext.userId,
          resourceId: deviceTypeId,
          requestId,
        })
        return toSafeDeviceType(deactivated)
      }

      const current = await repository.findDeviceTypeById(deviceTypeId)
      if (!current) throw notFoundDeviceType()
      return toSafeDeviceType(current)
    })
  }

  return Object.freeze({
    listDeviceTypes,
    listDeviceTypesPage,
    getDeviceType,
    createDeviceType,
    updateDeviceType,
    deactivateDeviceType,
  })
}

export const deviceTypeService = createDeviceTypeService()
