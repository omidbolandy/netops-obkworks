import { randomUUID } from 'node:crypto'
import ipaddr from 'ipaddr.js'
import {
  withIntegrityTransaction,
  withReadOnlyTransaction,
} from '../database/connection.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { createIpAddressRepository } from '../repositories/ipAddressRepository.js'
import { AppError } from '../utils/AppError.js'
import { writeAuditEvent } from './auditWriter.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function inconsistentIpAddress() {
  return new AppError('IP Address relationship data is inconsistent', {
    statusCode: 500,
    code: 'IP_ADDRESS_INTEGRITY_ERROR',
  })
}

function parseAssignmentTimestamp(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  if (typeof value !== 'string') return null

  const timestamp = new Date(value)
  return Number.isNaN(timestamp.getTime()) ? null : timestamp
}

function toSafeAssignment(assignment) {
  const networkInterface = assignment?.interface
  const device = networkInterface?.device
  const assignedAt = parseAssignmentTimestamp(assignment?.assignedAt)
  const releasedAt = assignment?.releasedAt === null
    ? null
    : parseAssignmentTimestamp(assignment?.releasedAt)
  if (
    !assignment
    || typeof assignment.id !== 'string'
    || !assignedAt
    || (assignment.releasedAt !== null && !releasedAt)
    || typeof networkInterface?.id !== 'string'
    || typeof networkInterface.name !== 'string'
    || typeof networkInterface.administrativeStatus !== 'string'
    || typeof device?.id !== 'string'
    || typeof device.name !== 'string'
    || typeof device.status !== 'string'
  ) {
    throw inconsistentIpAddress()
  }

  return Object.freeze({
    id: assignment.id,
    assignedAt,
    releasedAt,
    interface: Object.freeze({
      id: networkInterface.id,
      name: networkInterface.name,
      administrativeStatus: networkInterface.administrativeStatus,
      device: Object.freeze({
        id: device.id,
        name: device.name,
        hostname: device.hostname,
        status: device.status,
      }),
    }),
  })
}

function toSafeIpAddress(row) {
  if (
    typeof row.site_id !== 'string'
    || typeof row.site_code !== 'string'
    || typeof row.site_display_name !== 'string'
    || typeof row.prefix_id !== 'string'
    || typeof row.prefix_value !== 'string'
    || row.prefix_retired_at !== null
    || typeof row.address !== 'string'
    || !Array.isArray(row.assignments)
  ) {
    throw inconsistentIpAddress()
  }

  return Object.freeze({
    id: row.id,
    site: Object.freeze({
      id: row.site_id,
      code: row.site_code,
      displayName: row.site_display_name,
      isActive: row.site_is_active,
    }),
    networkPrefix: Object.freeze({
      id: row.prefix_id,
      prefix: row.prefix_value,
    }),
    address: row.address,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    assignments: Object.freeze(row.assignments.map(toSafeAssignment)),
  })
}

function normalizeIpAddressValue(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError('A valid IP address is required.', {
      statusCode: 422,
      code: 'INVALID_IP_ADDRESS',
    })
  }

  const trimmed = value.trim()
  if (trimmed.includes('/')) {
    throw new AppError('A host IP address is required, not a CIDR prefix.', {
      statusCode: 422,
      code: 'INVALID_IP_ADDRESS',
    })
  }

  try {
    const parsed = ipaddr.parse(trimmed)
    return parsed.toString()
  } catch {
    throw new AppError('A valid IP address is required.', {
      statusCode: 422,
      code: 'INVALID_IP_ADDRESS',
    })
  }
}

function mapIpAddressCommitError(error) {
  if (error?.code === '23505') {
    if (error.constraint === 'uq_ip_addresses_site_address') {
      return new AppError('An IP Address already exists in this Site.', {
        statusCode: 409,
        code: 'IP_ADDRESS_ALREADY_EXISTS',
      })
    }
  }
  if (error?.code === '23514') {
    if (error.constraint === 'ck_ip_address_current_prefix_containment') {
      return new AppError('The IP Address falls outside the selected Prefix.', {
        statusCode: 409,
        code: 'IP_ADDRESS_OUTSIDE_PREFIX',
      })
    }
  }
  if (error?.code === '23503') {
    if (error.constraint === 'fk_ip_addresses_prefix') {
      return new AppError('The selected Prefix cannot be used for this IP Address.', {
        statusCode: 409,
        code: 'IP_ADDRESS_PREFIX_CONFLICT',
      })
    }
  }
  return undefined
}

export function createIpAddressService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  makeIpAddressId = randomUUID,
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

  function invalidInput(message, code = 'INVALID_IP_ADDRESS_INPUT') {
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

  function runIntegrityTransaction(operation) {
    return integrityTransaction(operation, { mapCommitError: mapIpAddressCommitError })
  }

  async function listIpAddresses() {
    const rows = await readOnlyTransaction((transaction) =>
      createIpAddressRepository(transaction).listIpAddresses())
    return Object.freeze(rows.map(toSafeIpAddress))
  }

  async function listIpAddressesPage(options) {
    const result = await readOnlyTransaction((transaction) =>
      createIpAddressRepository(transaction).listIpAddressesPage(options))
    return {
      items: Object.freeze(result.rows.map(toSafeIpAddress)),
      total: result.total,
    }
  }

  async function getIpAddress(ipAddressId) {
    if (typeof ipAddressId !== 'string' || !UUID_PATTERN.test(ipAddressId)) {
      throw new AppError('IP Address ID is invalid', {
        statusCode: 422,
        code: 'INVALID_IP_ADDRESS_ID',
      })
    }

    const row = await readOnlyTransaction((transaction) =>
      createIpAddressRepository(transaction).findIpAddressById(ipAddressId))
    if (!row) {
      throw new AppError('IP Address was not found', {
        statusCode: 404,
        code: 'IP_ADDRESS_NOT_FOUND',
      })
    }
    return toSafeIpAddress(row)
  }

  async function createIpAddress(input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    assertInputObject(input, new Set(['prefixId', 'address', 'description']))
    if (typeof input.prefixId !== 'string' || !UUID_PATTERN.test(input.prefixId)) {
      throw invalidInput('A valid Prefix ID is required.', 'INVALID_IP_ADDRESS_PREFIX_ID')
    }
    if (typeof input.address !== 'string' || !input.address.trim()) {
      throw invalidInput('A valid IP address is required.', 'INVALID_IP_ADDRESS')
    }
    if (Object.hasOwn(input, 'description') && input.description !== null && typeof input.description !== 'string') {
      throw invalidInput('IP Address description must be a string or null.', 'INVALID_IP_ADDRESS_DESCRIPTION')
    }

    const normalizedAddress = normalizeIpAddressValue(input.address)
    const id = makeIpAddressId()
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      throw new TypeError('IP Address ID generator returned an invalid ID')
    }

    return runIntegrityTransaction(async (transaction) => {
      const repository = createIpAddressRepository(transaction)
      const prefix = await repository.findPrefixForIpAddressCreate(input.prefixId)
      if (!prefix) {
        throw new AppError('The selected Prefix was not found.', {
          statusCode: 422,
          code: 'IP_ADDRESS_PREFIX_NOT_FOUND',
        })
      }
      if (!prefix.site_is_active) {
        throw new AppError('The selected Site is inactive.', {
          statusCode: 409,
          code: 'SITE_INACTIVE',
        })
      }
      if (prefix.retired_at !== null) {
        throw new AppError('The selected Prefix is retired.', {
          statusCode: 409,
          code: 'PREFIX_ALREADY_RETIRED',
        })
      }

      const existing = await repository.findIpAddressBySiteAndAddress(prefix.site_id, normalizedAddress)
      if (existing) {
        throw new AppError('An IP Address already exists in this Site.', {
          statusCode: 409,
          code: 'IP_ADDRESS_ALREADY_EXISTS',
        })
      }

      const created = await repository.createIpAddress({
        id,
        siteId: prefix.site_id,
        prefixId: input.prefixId,
        address: normalizedAddress,
        description: input.description ?? null,
      })
      if (!created) {
        throw new AppError('IP Address could not be created.', {
          statusCode: 500,
          code: 'IP_ADDRESS_CREATE_FAILED',
        })
      }

      await writeAudit(transaction, {
        type: 'ip_address.created',
        actorUserId: actorContext.userId,
        resourceId: id,
        requestId,
      })
      return toSafeIpAddress(created)
    })
  }

  async function updateIpAddress(ipAddressId, input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    if (typeof ipAddressId !== 'string' || !UUID_PATTERN.test(ipAddressId)) {
      throw new AppError('IP Address ID is invalid', {
        statusCode: 422,
        code: 'INVALID_IP_ADDRESS_ID',
      })
    }
    assertInputObject(input, new Set(['description']))
    if (Object.hasOwn(input, 'description') && input.description !== null && typeof input.description !== 'string') {
      throw invalidInput('IP Address description must be a string or null.', 'INVALID_IP_ADDRESS_DESCRIPTION')
    }

    return runIntegrityTransaction(async (transaction) => {
      const repository = createIpAddressRepository(transaction)
      const current = await repository.findIpAddressForUpdate(ipAddressId)
      if (!current) {
        throw new AppError('IP Address was not found', {
          statusCode: 404,
          code: 'IP_ADDRESS_NOT_FOUND',
        })
      }
      if (current.description === input.description || (current.description === null && input.description === null)) {
        return toSafeIpAddress(await repository.findIpAddressById(ipAddressId))
      }
      const updated = await repository.updateIpAddressDescription(ipAddressId, input.description ?? null)
      if (updated) {
        await writeAudit(transaction, {
          type: 'ip_address.updated',
          actorUserId: actorContext.userId,
          resourceId: ipAddressId,
          requestId,
        })
        return toSafeIpAddress(updated)
      }
      return toSafeIpAddress(await repository.findIpAddressById(ipAddressId))
    })
  }

  return Object.freeze({
    listIpAddresses,
    listIpAddressesPage,
    getIpAddress,
    createIpAddress,
    updateIpAddress,
  })
}

export const ipAddressService = createIpAddressService()
