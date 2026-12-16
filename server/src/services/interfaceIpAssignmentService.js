import { randomUUID } from 'node:crypto'
import {
  withIntegrityTransaction,
  withReadOnlyTransaction,
} from '../database/connection.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { createInterfaceIpAssignmentRepository } from '../repositories/interfaceIpAssignmentRepository.js'
import { AppError } from '../utils/AppError.js'
import { writeAuditEvent } from './auditWriter.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function parseAssignmentTimestamp(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  if (typeof value !== 'string') return null

  const timestamp = new Date(value)
  return Number.isNaN(timestamp.getTime()) ? null : timestamp
}

function inconsistentAssignment() {
  return new AppError('Interface IP Assignment relationship data is inconsistent', {
    statusCode: 500,
    code: 'INTERFACE_IP_ASSIGNMENT_INTEGRITY_ERROR',
  })
}

function toSafeInterfaceIpAssignment(row) {
  const assignedAt = parseAssignmentTimestamp(row.assigned_at)
  const releasedAt = row.released_at === null
    ? null
    : parseAssignmentTimestamp(row.released_at)

  if (
    typeof row.site_id !== 'string'
    || typeof row.site_code !== 'string'
    || typeof row.site_display_name !== 'string'
    || typeof row.interface_id !== 'string'
    || typeof row.interface_name !== 'string'
    || typeof row.interface_administrative_status !== 'string'
    || typeof row.device_id !== 'string'
    || typeof row.device_name !== 'string'
    || typeof row.device_hostname !== 'string'
    || typeof row.device_status !== 'string'
    || typeof row.ip_address_id !== 'string'
    || typeof row.ip_address_address !== 'string'
    || typeof row.prefix_id !== 'string'
    || typeof row.prefix_value !== 'string'
    || !assignedAt
  ) {
    throw inconsistentAssignment()
  }

  return Object.freeze({
    id: row.id,
    site: Object.freeze({
      id: row.site_id,
      code: row.site_code,
      displayName: row.site_display_name,
      isActive: row.site_is_active,
    }),
    interface: Object.freeze({
      id: row.interface_id,
      name: row.interface_name,
      administrativeStatus: row.interface_administrative_status,
      device: Object.freeze({
        id: row.device_id,
        name: row.device_name,
        hostname: row.device_hostname,
        status: row.device_status,
      }),
    }),
    ipAddress: Object.freeze({
      id: row.ip_address_id,
      address: row.ip_address_address,
      description: row.ip_address_description,
      networkPrefix: Object.freeze({
        id: row.prefix_id,
        prefix: row.prefix_value,
      }),
    }),
    assignedAt,
    releasedAt,
  })
}

function mapAssignmentCommitError(error) {
  if (error?.code === '23505') {
    if (error.constraint === 'pi_interface_ip_assignments_active_ip') {
      return new AppError('This IP Address is already assigned to an active Interface.', {
        statusCode: 409,
        code: 'IP_ADDRESS_ALREADY_ASSIGNED',
      })
    }
  }
  if (error?.code === '23503') {
    if (
      error.constraint === 'fk_interface_ip_assignments_interface'
      || error.constraint === 'fk_interface_ip_assignments_ip'
    ) {
      return new AppError('The selected Interface and IP Address ownership could not be preserved.', {
        statusCode: 409,
        code: 'INTERFACE_IP_ASSIGNMENT_REFERENCE_CONFLICT',
      })
    }
  }
  return undefined
}

export function createInterfaceIpAssignmentService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  makeAssignmentId = randomUUID,
} = {}) {
  function requireAssignmentWriter(actorContext) {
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

  function invalidInput(message, code = 'INVALID_INTERFACE_IP_ASSIGNMENT_INPUT') {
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
    return integrityTransaction(operation, { mapCommitError: mapAssignmentCommitError })
  }

  async function listInterfaceIpAssignments() {
    const rows = await readOnlyTransaction((transaction) =>
      createInterfaceIpAssignmentRepository(transaction).listInterfaceIpAssignments())
    return Object.freeze(rows.map(toSafeInterfaceIpAssignment))
  }

  async function listInterfaceIpAssignmentsPage(options) {
    const result = await readOnlyTransaction((transaction) =>
      createInterfaceIpAssignmentRepository(transaction).listInterfaceIpAssignmentsPage(options))
    return {
      items: Object.freeze(result.rows.map(toSafeInterfaceIpAssignment)),
      total: result.total,
    }
  }

  async function getInterfaceIpAssignment(assignmentId) {
    if (typeof assignmentId !== 'string' || !UUID_PATTERN.test(assignmentId)) {
      throw new AppError('Interface IP Assignment ID is invalid', {
        statusCode: 422,
        code: 'INVALID_INTERFACE_IP_ASSIGNMENT_ID',
      })
    }

    const row = await readOnlyTransaction((transaction) =>
      createInterfaceIpAssignmentRepository(transaction)
        .findInterfaceIpAssignmentByIdWithDetails(assignmentId))
    if (!row) {
      throw new AppError('Interface IP Assignment was not found', {
        statusCode: 404,
        code: 'INTERFACE_IP_ASSIGNMENT_NOT_FOUND',
      })
    }
    return toSafeInterfaceIpAssignment(row)
  }

  async function createInterfaceIpAssignment(input, actorContext, requestId = null) {
    requireAssignmentWriter(actorContext)
    assertInputObject(input, new Set(['interfaceId', 'ipAddressId']))
    if (typeof input.interfaceId !== 'string' || !UUID_PATTERN.test(input.interfaceId)) {
      throw invalidInput('A valid Interface ID is required.', 'INVALID_INTERFACE_IP_ASSIGNMENT_INTERFACE_ID')
    }
    if (typeof input.ipAddressId !== 'string' || !UUID_PATTERN.test(input.ipAddressId)) {
      throw invalidInput('A valid IP Address ID is required.', 'INVALID_INTERFACE_IP_ASSIGNMENT_IP_ADDRESS_ID')
    }

    const id = makeAssignmentId()
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      throw new TypeError('Interface IP Assignment ID generator returned an invalid ID')
    }

    return runIntegrityTransaction(async (transaction) => {
      const repository = createInterfaceIpAssignmentRepository(transaction)
      const networkInterface = await repository.findInterfaceForAssignment(input.interfaceId)
      if (!networkInterface) {
        throw new AppError('The selected Interface was not found.', {
          statusCode: 422,
          code: 'INTERFACE_NOT_FOUND',
        })
      }
      if (!networkInterface.site_is_active) {
        throw new AppError('The selected Site is inactive.', {
          statusCode: 409,
          code: 'SITE_INACTIVE',
        })
      }
      if (networkInterface.device_status === 'inactive') {
        throw new AppError('The selected Device is inactive.', {
          statusCode: 409,
          code: 'DEVICE_INACTIVE',
        })
      }

      const ipAddress = await repository.findIpAddressForAssignment(input.ipAddressId)
      if (!ipAddress) {
        throw new AppError('The selected IP Address was not found.', {
          statusCode: 422,
          code: 'IP_ADDRESS_NOT_FOUND',
        })
      }
      if (ipAddress.site_id !== networkInterface.site_id) {
        throw new AppError('The Interface and IP Address must belong to the same Site.', {
          statusCode: 409,
          code: 'INTERFACE_IP_ASSIGNMENT_SITE_CONFLICT',
        })
      }
      if (!ipAddress.site_is_active) {
        throw new AppError('The selected Site is inactive.', {
          statusCode: 409,
          code: 'SITE_INACTIVE',
        })
      }
      if (ipAddress.prefix_retired_at !== null) {
        throw new AppError('The selected Prefix is retired.', {
          statusCode: 409,
          code: 'PREFIX_ALREADY_RETIRED',
        })
      }

      const activeAssignment = await repository.findExistingActiveAssignment(
        networkInterface.site_id,
        ipAddress.id,
      )
      if (activeAssignment) {
        throw new AppError('This IP Address is already assigned to an active Interface.', {
          statusCode: 409,
          code: 'IP_ADDRESS_ALREADY_ASSIGNED',
        })
      }

      const created = await repository.createInterfaceIpAssignment({
        id,
        siteId: networkInterface.site_id,
        interfaceId: input.interfaceId,
        ipAddressId: input.ipAddressId,
      })
      if (!created) {
        throw new AppError('Interface IP Assignment could not be created.', {
          statusCode: 500,
          code: 'INTERFACE_IP_ASSIGNMENT_CREATE_FAILED',
        })
      }

      await writeAudit(transaction, {
        type: 'interface_ip_assignment.created',
        actorUserId: actorContext.userId,
        resourceId: id,
        requestId,
      })

      return toSafeInterfaceIpAssignment(await repository.findInterfaceIpAssignmentByIdWithDetails(id))
    })
  }

  async function releaseInterfaceIpAssignment(assignmentId, actorContext, requestId = null) {
    requireAssignmentWriter(actorContext)
    if (typeof assignmentId !== 'string' || !UUID_PATTERN.test(assignmentId)) {
      throw new AppError('Interface IP Assignment ID is invalid', {
        statusCode: 422,
        code: 'INVALID_INTERFACE_IP_ASSIGNMENT_ID',
      })
    }

    return runIntegrityTransaction(async (transaction) => {
      const repository = createInterfaceIpAssignmentRepository(transaction)
      const current = await repository.findInterfaceIpAssignmentById(assignmentId)
      if (!current) {
        throw new AppError('Interface IP Assignment was not found', {
          statusCode: 404,
          code: 'INTERFACE_IP_ASSIGNMENT_NOT_FOUND',
        })
      }
      if (current.released_at !== null) {
        throw new AppError('The Interface IP Assignment is already released.', {
          statusCode: 409,
          code: 'ASSIGNMENT_ALREADY_RELEASED',
        })
      }

      const released = await repository.releaseInterfaceIpAssignment(assignmentId)
      if (!released) {
        throw new AppError('The Interface IP Assignment could not be released.', {
          statusCode: 500,
          code: 'INTERFACE_IP_ASSIGNMENT_RELEASE_FAILED',
        })
      }

      await writeAudit(transaction, {
        type: 'interface_ip_assignment.released',
        actorUserId: actorContext.userId,
        resourceId: assignmentId,
        requestId,
      })

      return toSafeInterfaceIpAssignment(await repository.findInterfaceIpAssignmentByIdWithDetails(assignmentId))
    })
  }

  return Object.freeze({
    listInterfaceIpAssignments,
    listInterfaceIpAssignmentsPage,
    getInterfaceIpAssignment,
    createInterfaceIpAssignment,
    releaseInterfaceIpAssignment,
  })
}

export const interfaceIpAssignmentService = createInterfaceIpAssignmentService()
