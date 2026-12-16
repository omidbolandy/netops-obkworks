import { randomUUID } from 'node:crypto'
import {
  withIntegrityTransaction,
  withReadOnlyTransaction,
} from '../database/connection.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { createInterfaceRepository } from '../repositories/interfaceRepository.js'
import { AppError } from '../utils/AppError.js'
import { isValidMacAddress } from '../utils/macAddress.js'
import { writeAuditEvent } from './auditWriter.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const ADMINISTRATIVE_STATUSES = new Set(['enabled', 'disabled'])
const VLAN_MODES = new Set(['access', 'trunk'])
const UPDATE_FIELDS = new Set([
  'name',
  'administrativeStatus',
  'vlanMode',
  'macAddress',
  'description',
])

function mapVlanIntegrityCommitError(error) {
  if (
    error?.code === '23514'
    && error?.constraint === 'ck_interface_vlan_mode_membership_compatibility'
  ) {
    return new AppError('Interface VLAN mode conflicts with existing memberships.', {
      statusCode: 409,
      code: 'INTERFACE_VLAN_MEMBERSHIP_CONFLICT',
    })
  }
  return undefined
}

function mapInterfaceNameConflict(error) {
  let cause = error
  while (cause && typeof cause === 'object') {
    if (
      cause.code === '23505'
      && cause.constraint === 'uq_interfaces_device_name'
    ) {
      return new AppError('An Interface with this name already exists on the selected Device.', {
        statusCode: 409,
        code: 'INTERFACE_NAME_CONFLICT',
        cause: error,
      })
    }
    cause = cause.cause
  }
  return error
}

function toSafeInterface(row) {
  return Object.freeze({
    id: row.id,
    siteId: row.site_id,
    device: Object.freeze({
      id: row.device_id,
      name: row.device_name,
      hostname: row.device_hostname,
      status: row.device_status,
      site: Object.freeze({
        id: row.site_id,
        code: row.site_code,
        displayName: row.site_display_name,
      }),
    }),
    name: row.name,
    administrativeStatus: row.administrative_status,
    vlanMode: row.vlan_mode,
    macAddress: row.mac_address,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })
}

export function createInterfaceService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  makeInterfaceId = randomUUID,
} = {}) {
  function invalidInput(message, code = 'INVALID_INTERFACE_INPUT') {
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

  function validateName(value) {
    if (typeof value !== 'string' || !value.trim()) {
      throw invalidInput('Interface name is required.', 'INVALID_INTERFACE_NAME')
    }
    return value.trim()
  }

  function validateVlanMode(value) {
    if (value !== null && !VLAN_MODES.has(value)) {
      throw invalidInput('VLAN mode must be access, trunk, or null.', 'INVALID_INTERFACE_VLAN_MODE')
    }
  }

  function validateMacAddress(value) {
    if (value !== null && !isValidMacAddress(value)) {
      throw invalidInput('MAC address is invalid.', 'INVALID_INTERFACE_MAC_ADDRESS')
    }
  }

  function notFoundInterface() {
    return new AppError('Interface was not found', {
      statusCode: 404,
      code: 'INTERFACE_NOT_FOUND',
    })
  }

  function invalidInterfaceId() {
    return new AppError('Interface ID is invalid', {
      statusCode: 422,
      code: 'INVALID_INTERFACE_ID',
    })
  }

  async function findCurrentInterface(repository, interfaceId) {
    const current = await repository.findInterfaceById(interfaceId)
    if (!current) throw notFoundInterface()
    return toSafeInterface(current)
  }

  function runIntegrityTransaction(operation) {
    return integrityTransaction(operation, { mapCommitError: mapVlanIntegrityCommitError })
  }

  async function listInterfaces() {
    const rows = await readOnlyTransaction((transaction) =>
      createInterfaceRepository(transaction).listInterfaces())
    return Object.freeze(rows.map(toSafeInterface))
  }

  async function listInterfacesPage(options) {
    const result = await readOnlyTransaction((transaction) =>
      createInterfaceRepository(transaction).listInterfacesPage(options))
    return {
      items: Object.freeze(result.rows.map(toSafeInterface)),
      total: result.total,
    }
  }

  async function getInterface(interfaceId) {
    if (typeof interfaceId !== 'string' || !UUID_PATTERN.test(interfaceId)) {
      throw new AppError('Interface ID is invalid', {
        statusCode: 422,
        code: 'INVALID_INTERFACE_ID',
      })
    }

    const row = await readOnlyTransaction((transaction) =>
      createInterfaceRepository(transaction).findInterfaceById(interfaceId))
    if (!row) {
      throw new AppError('Interface was not found', {
        statusCode: 404,
        code: 'INTERFACE_NOT_FOUND',
      })
    }
    return toSafeInterface(row)
  }

  async function createInterface(input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    const allowedFields = new Set([
      'deviceId',
      'name',
      'vlanMode',
      'macAddress',
      'description',
    ])
    assertInputObject(input, allowedFields)
    if (typeof input.deviceId !== 'string' || !UUID_PATTERN.test(input.deviceId)) {
      throw invalidInput('A valid Device ID is required.', 'INVALID_INTERFACE_DEVICE_ID')
    }
    const name = validateName(input.name)
    for (const field of ['vlanMode', 'macAddress', 'description']) {
      if (Object.hasOwn(input, field) && input[field] !== null && typeof input[field] !== 'string') {
        throw invalidInput(`Interface ${field} must be a string or null.`, `INVALID_INTERFACE_${field.toUpperCase()}`)
      }
    }
    if (Object.hasOwn(input, 'vlanMode')) validateVlanMode(input.vlanMode)
    if (Object.hasOwn(input, 'macAddress')) validateMacAddress(input.macAddress)

    const id = makeInterfaceId()
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      throw new TypeError('Interface ID generator returned an invalid ID')
    }

    return runIntegrityTransaction(async (transaction) => {
      const repository = createInterfaceRepository(transaction)
      const device = await repository.findDeviceForCreate(input.deviceId)
      if (!device) {
        throw new AppError('The selected Device was not found.', {
          statusCode: 422,
          code: 'INTERFACE_DEVICE_NOT_FOUND',
        })
      }
      if (device.status !== 'active') {
        throw new AppError('The selected Device is not active.', {
          statusCode: 422,
          code: 'INTERFACE_DEVICE_INACTIVE',
        })
      }
      if (!device.site_is_active) {
        throw new AppError('The selected Site is inactive.', {
          statusCode: 422,
          code: 'INTERFACE_SITE_INACTIVE',
        })
      }

      let created
      try {
        created = await repository.createInterface({
          id,
          siteId: device.site_id,
          deviceId: input.deviceId,
          name,
          vlanMode: input.vlanMode ?? null,
          macAddress: input.macAddress ?? null,
          description: input.description ?? null,
        })
      } catch (error) {
        throw mapInterfaceNameConflict(error)
      }
      if (!created) {
        throw new AppError('Interface could not be created.', {
          statusCode: 500,
          code: 'INTERFACE_CREATE_FAILED',
        })
      }

      await writeAudit(transaction, {
        type: 'interface.created',
        actorUserId: actorContext.userId,
        resourceId: id,
        requestId,
      })
      return findCurrentInterface(repository, id)
    })
  }

  async function updateInterface(interfaceId, input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    if (typeof interfaceId !== 'string' || !UUID_PATTERN.test(interfaceId)) {
      throw invalidInterfaceId()
    }
    assertInputObject(input, UPDATE_FIELDS)
    if (Object.keys(input).length === 0) {
      throw invalidInput('At least one mutable Interface field is required.')
    }

    const updates = { ...input }
    if (Object.hasOwn(input, 'name')) updates.name = validateName(input.name)
    if (
      Object.hasOwn(input, 'administrativeStatus')
      && !ADMINISTRATIVE_STATUSES.has(input.administrativeStatus)
    ) {
      throw invalidInput(
        'Administrative status must be enabled or disabled.',
        'INVALID_INTERFACE_ADMINISTRATIVE_STATUS',
      )
    }
    if (Object.hasOwn(input, 'vlanMode')) validateVlanMode(input.vlanMode)
    for (const field of ['macAddress', 'description']) {
      if (Object.hasOwn(input, field) && input[field] !== null && typeof input[field] !== 'string') {
        throw invalidInput(`Interface ${field} must be a string or null.`, `INVALID_INTERFACE_${field.toUpperCase()}`)
      }
    }
    if (Object.hasOwn(input, 'macAddress')) validateMacAddress(input.macAddress)

    return runIntegrityTransaction(async (transaction) => {
      const repository = createInterfaceRepository(transaction)
      let updated
      try {
        updated = await repository.updateInterface(interfaceId, updates)
      } catch (error) {
        throw mapInterfaceNameConflict(error)
      }
      if (updated) {
        await writeAudit(transaction, {
          type: 'interface.updated',
          actorUserId: actorContext.userId,
          resourceId: interfaceId,
          requestId,
        })
      }
      return findCurrentInterface(repository, interfaceId)
    })
  }

  return Object.freeze({
    listInterfaces,
    listInterfacesPage,
    getInterface,
    createInterface,
    updateInterface,
  })
}

export const interfaceService = createInterfaceService()
