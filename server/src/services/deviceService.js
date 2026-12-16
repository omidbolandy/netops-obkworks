import { randomUUID } from 'node:crypto'
import {
  withIntegrityTransaction,
  withReadOnlyTransaction,
} from '../database/connection.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { createDeviceRepository } from '../repositories/deviceRepository.js'
import { AppError } from '../utils/AppError.js'
import { writeAuditEvent } from './auditWriter.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const DEVICE_STATUSES = new Set(['active', 'inactive', 'maintenance'])
const UPDATE_FIELDS = new Set(['name', 'hostname', 'manufacturer', 'model', 'serialNumber'])

function mapDeviceNameConflict(error) {
  let cause = error
  while (cause && typeof cause === 'object') {
    if (
      cause.code === '23505'
      && cause.constraint === 'uq_devices_site_name'
    ) {
      return new AppError('A Device with this name already exists at the selected Site.', {
        statusCode: 409,
        code: 'DEVICE_NAME_CONFLICT',
        cause: error,
      })
    }
    cause = cause.cause
  }
  return error
}

function toSafeDevice(row) {
  return Object.freeze({
    id: row.id,
    site: Object.freeze({
      id: row.site_id,
      code: row.site_code,
      displayName: row.site_display_name,
      isActive: row.site_is_active,
    }),
    deviceType: Object.freeze({
      id: row.device_type_id,
      code: row.device_type_code,
      displayName: row.device_type_display_name,
      isActive: row.device_type_is_active,
    }),
    name: row.name,
    hostname: row.hostname,
    manufacturer: row.manufacturer,
    model: row.model,
    serialNumber: row.serial_number,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })
}

export function createDeviceService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  makeDeviceId = randomUUID,
} = {}) {
  function invalidInput(message, code = 'INVALID_DEVICE_INPUT') {
    return new AppError(message, { statusCode: 422, code })
  }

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

  function notFoundDevice() {
    return new AppError('Device was not found', {
      statusCode: 404,
      code: 'DEVICE_NOT_FOUND',
    })
  }

  function invalidDeviceId() {
    return new AppError('Device ID is invalid', {
      statusCode: 422,
      code: 'INVALID_DEVICE_ID',
    })
  }

  function validateDeviceName(value) {
    if (typeof value !== 'string' || !value.trim()) {
      throw invalidInput('Device name is required.', 'INVALID_DEVICE_NAME')
    }
    return value.trim()
  }

  function validateNullableTextFields(input, fields) {
    for (const field of fields) {
      if (Object.hasOwn(input, field) && input[field] !== null && typeof input[field] !== 'string') {
        throw invalidInput(`Device ${field} must be a string or null.`, `INVALID_DEVICE_${field.toUpperCase()}`)
      }
    }
  }

  function validateDeviceReferences({ siteId, deviceTypeId }) {
    if (typeof siteId !== 'string' || !UUID_PATTERN.test(siteId)) {
      throw invalidInput('A valid Site ID is required.', 'INVALID_DEVICE_SITE_ID')
    }
    if (typeof deviceTypeId !== 'string' || !UUID_PATTERN.test(deviceTypeId)) {
      throw invalidInput('A valid Device Type ID is required.', 'INVALID_DEVICE_TYPE_ID')
    }
  }

  async function findCurrentDevice(repository, deviceId) {
    const current = await repository.findDeviceById(deviceId)
    if (!current) throw notFoundDevice()
    return toSafeDevice(current)
  }

  async function listDevices() {
    const rows = await readOnlyTransaction((transaction) =>
      createDeviceRepository(transaction).listDevices())
    return Object.freeze(rows.map(toSafeDevice))
  }

  async function listDevicesPage(options) {
    const result = await readOnlyTransaction((transaction) =>
      createDeviceRepository(transaction).listDevicesPage(options))
    return {
      items: Object.freeze(result.rows.map(toSafeDevice)),
      total: result.total,
    }
  }

  async function getDevice(deviceId) {
    if (typeof deviceId !== 'string' || !UUID_PATTERN.test(deviceId)) {
      throw new AppError('Device ID is invalid', {
        statusCode: 422,
        code: 'INVALID_DEVICE_ID',
      })
    }

    const row = await readOnlyTransaction((transaction) =>
      createDeviceRepository(transaction).findDeviceById(deviceId))
    if (!row) {
      throw new AppError('Device was not found', {
        statusCode: 404,
        code: 'DEVICE_NOT_FOUND',
      })
    }
    return toSafeDevice(row)
  }

  async function createDevice(input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    const allowedFields = new Set([
      'siteId',
      'deviceTypeId',
      'name',
      'hostname',
      'manufacturer',
      'model',
      'serialNumber',
    ])
    assertInputObject(input, allowedFields)
    validateDeviceReferences(input)
    const name = validateDeviceName(input.name)
    validateNullableTextFields(input, ['hostname', 'manufacturer', 'model', 'serialNumber'])

    const id = makeDeviceId()
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      throw new TypeError('Device ID generator returned an invalid ID')
    }

    return integrityTransaction(async (transaction) => {
      const repository = createDeviceRepository(transaction)
      const site = await repository.findSiteReferenceById(input.siteId)
      if (!site) {
        throw new AppError('The selected Site was not found.', {
          statusCode: 422,
          code: 'DEVICE_SITE_NOT_FOUND',
        })
      }
      if (!site.is_active) {
        throw new AppError('The selected Site is inactive.', {
          statusCode: 422,
          code: 'DEVICE_SITE_INACTIVE',
        })
      }

      const deviceType = await repository.findDeviceTypeReferenceById(input.deviceTypeId)
      if (!deviceType) {
        throw new AppError('The selected Device Type was not found.', {
          statusCode: 422,
          code: 'DEVICE_TYPE_NOT_FOUND',
        })
      }
      if (!deviceType.is_active) {
        throw new AppError('The selected Device Type is inactive.', {
          statusCode: 422,
          code: 'DEVICE_TYPE_INACTIVE',
        })
      }

      let created
      try {
        created = await repository.createDevice({
          id,
          siteId: input.siteId,
          deviceTypeId: input.deviceTypeId,
          name,
          hostname: input.hostname ?? null,
          manufacturer: input.manufacturer ?? null,
          model: input.model ?? null,
          serialNumber: input.serialNumber ?? null,
        })
      } catch (error) {
        throw mapDeviceNameConflict(error)
      }
      if (!created) {
        throw new AppError('Device could not be created.', {
          statusCode: 500,
          code: 'DEVICE_CREATE_FAILED',
        })
      }

      await writeAudit(transaction, {
        type: 'device.created',
        actorUserId: actorContext.userId,
        resourceId: id,
        requestId,
      })
      return findCurrentDevice(repository, id)
    })
  }

  async function updateDevice(deviceId, input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    if (typeof deviceId !== 'string' || !UUID_PATTERN.test(deviceId)) throw invalidDeviceId()
    assertInputObject(input, UPDATE_FIELDS)
    if (Object.keys(input).length === 0) {
      throw invalidInput('At least one mutable Device field is required.')
    }
    validateNullableTextFields(input, ['hostname', 'manufacturer', 'model', 'serialNumber'])

    const updates = { ...input }
    if (Object.hasOwn(input, 'name')) updates.name = validateDeviceName(input.name)

    return integrityTransaction(async (transaction) => {
      const repository = createDeviceRepository(transaction)
      let updated
      try {
        updated = await repository.updateDevice(deviceId, updates)
      } catch (error) {
        throw mapDeviceNameConflict(error)
      }
      if (updated) {
        await writeAudit(transaction, {
          type: 'device.updated',
          actorUserId: actorContext.userId,
          resourceId: deviceId,
          requestId,
        })
      }
      return findCurrentDevice(repository, deviceId)
    })
  }

  async function changeDeviceStatus(deviceId, input, actorContext, requestId = null) {
    if (!isTrustedActor(actorContext)) {
      throw new AppError('Authentication is required', {
        statusCode: 401,
        code: 'AUTHENTICATION_REQUIRED',
      })
    }
    if (typeof deviceId !== 'string' || !UUID_PATTERN.test(deviceId)) throw invalidDeviceId()
    assertInputObject(input, new Set(['status']))
    if (!DEVICE_STATUSES.has(input.status)) {
      throw invalidInput('Device status is invalid.', 'INVALID_DEVICE_STATUS')
    }
    if (
      input.status === 'inactive'
        ? actorContext.role !== 'admin'
        : !['admin', 'network-engineer'].includes(actorContext.role)
    ) {
      throw new AppError('The requested operation is not permitted', {
        statusCode: 403,
        code: 'FORBIDDEN',
      })
    }

    return integrityTransaction(async (transaction) => {
      const repository = createDeviceRepository(transaction)
      const updated = await repository.updateDeviceStatus(deviceId, input.status)
      if (updated) {
        await writeAudit(transaction, {
          type: 'device.status_changed',
          actorUserId: actorContext.userId,
          resourceId: deviceId,
          requestId,
        })
      }
      return findCurrentDevice(repository, deviceId)
    })
  }

  return Object.freeze({
    listDevices,
    listDevicesPage,
    getDevice,
    createDevice,
    updateDevice,
    changeDeviceStatus,
  })
}

export const deviceService = createDeviceService()
