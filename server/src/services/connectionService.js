import { randomUUID } from 'node:crypto'
import {
  withIntegrityTransaction,
  withReadOnlyTransaction,
} from '../database/connection.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { createConnectionRepository } from '../repositories/connectionRepository.js'
import { AppError } from '../utils/AppError.js'
import { writeAuditEvent } from './auditWriter.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const CONNECTION_TYPES = new Set(['physical', 'logical'])
const VERIFICATION_STATUSES = new Set(['verified', 'unverified'])
const PHYSICAL_ENDPOINT_ROLES = new Set(['A', 'B'])
const CREATE_FIELDS = new Set(['interfaceAId', 'interfaceBId', 'description', 'verificationStatus'])

function invalidInput(message, code = 'INVALID_CONNECTION_INPUT') {
  return new AppError(message, { statusCode: 422, code })
}

function requireWriter(actorContext, isTrustedActor) {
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

function assertInputObject(value, allowedFields) {
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
    || Reflect.ownKeys(value).some((key) => typeof key !== 'string' || !allowedFields.has(key))
  ) {
    throw invalidInput('Request contains unsupported fields.')
  }
}

function postgresError(error) {
  let current = error
  while (current && typeof current === 'object') {
    if (typeof current.code === 'string' && /^[0-9A-Z]{5}$/.test(current.code)) {
      return current
    }
    current = current.cause
  }
  return null
}

function mapConnectionIntegrityError(error) {
  const cause = postgresError(error)
  if (
    cause?.code === '23505'
    && cause.constraint === 'uq_active_physical_claim_interface'
  ) {
    return new AppError('An endpoint Interface already has an active Physical Connection.', {
      statusCode: 409,
      code: 'INTERFACE_ALREADY_CONNECTED',
      cause: error,
    })
  }
  if (
    cause?.code === '23503'
    && cause.constraint === 'fk_connection_endpoints_interface'
  ) {
    return new AppError('An endpoint Interface was not found.', {
      statusCode: 404,
      code: 'INTERFACE_NOT_FOUND',
      cause: error,
    })
  }
  return error
}

function mapConnectionCommitError(error) {
  const mapped = mapConnectionIntegrityError(error)
  return mapped === error ? undefined : mapped
}

function inconsistentConnection() {
  return new AppError('Connection relationship data is inconsistent', {
    statusCode: 500,
    code: 'CONNECTION_INTEGRITY_ERROR',
  })
}

function validateEndpoint(endpoint) {
  const networkInterface = endpoint?.interface
  const device = networkInterface?.device
  const site = device?.site
  if (
    !endpoint
    || !PHYSICAL_ENDPOINT_ROLES.has(endpoint.endpointRole)
    || typeof networkInterface?.id !== 'string'
    || typeof networkInterface.name !== 'string'
    || typeof networkInterface.administrativeStatus !== 'string'
    || typeof device?.id !== 'string'
    || typeof device.name !== 'string'
    || typeof device.status !== 'string'
    || typeof site?.id !== 'string'
    || typeof site.code !== 'string'
    || typeof site.displayName !== 'string'
  ) {
    throw inconsistentConnection()
  }
}

function toSafeConnection(row) {
  if (
    !CONNECTION_TYPES.has(row.connection_type)
    || !VERIFICATION_STATUSES.has(row.verification_status)
    || !Array.isArray(row.endpoints)
  ) {
    throw inconsistentConnection()
  }

  const endpoints = row.endpoints
  if (row.connection_type === 'logical') {
    if (endpoints.length !== 0) throw inconsistentConnection()
  } else {
    if (endpoints.length !== 2) throw inconsistentConnection()
    endpoints.forEach(validateEndpoint)
    const roles = new Set(endpoints.map(({ endpointRole }) => endpointRole))
    const interfaceIds = new Set(endpoints.map(({ interface: networkInterface }) =>
      networkInterface.id))
    if (
      roles.size !== 2
      || !roles.has('A')
      || !roles.has('B')
      || interfaceIds.size !== 2
    ) {
      throw inconsistentConnection()
    }
  }

  const orderedEndpoints = [...endpoints].sort((first, second) =>
    first.endpointRole.localeCompare(second.endpointRole))

  return Object.freeze({
    id: row.id,
    connectionType: row.connection_type,
    createdAt: row.created_at,
    endedAt: row.ended_at,
    description: row.description,
    verificationStatus: row.verification_status,
    endpoints: Object.freeze(orderedEndpoints.map((endpoint) => Object.freeze({
      endpointRole: endpoint.endpointRole,
      interface: endpoint.interface === null
        ? null
        : Object.freeze({
          id: endpoint.interface.id,
          name: endpoint.interface.name,
          administrativeStatus: endpoint.interface.administrativeStatus,
          vlanMode: endpoint.interface.vlanMode,
          macAddress: endpoint.interface.macAddress,
          description: endpoint.interface.description,
          device: endpoint.interface.device === null
            ? null
            : Object.freeze({
              id: endpoint.interface.device.id,
              name: endpoint.interface.device.name,
              hostname: endpoint.interface.device.hostname,
              status: endpoint.interface.device.status,
              site: endpoint.interface.device.site === null
                ? null
                : Object.freeze({ ...endpoint.interface.device.site }),
            }),
        }),
    }))),
  })
}

export function createConnectionService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  makeConnectionId = randomUUID,
} = {}) {
  function invalidConnectionId() {
    return new AppError('Connection ID is invalid', {
      statusCode: 422,
      code: 'INVALID_CONNECTION_ID',
    })
  }

  function connectionNotFound() {
    return new AppError('Connection was not found', {
      statusCode: 404,
      code: 'CONNECTION_NOT_FOUND',
    })
  }

  function logicalConnectionReadOnly() {
    return new AppError('Logical Connections are read-only.', {
      statusCode: 409,
      code: 'LOGICAL_CONNECTION_READ_ONLY',
    })
  }

  function assertPhysicalEndpoints(endpoints) {
    if (
      !Array.isArray(endpoints)
      || endpoints.length !== 2
      || !endpoints.some(({ endpoint_role: role }) => role === 'A')
      || !endpoints.some(({ endpoint_role: role }) => role === 'B')
      || endpoints[0].interface_id === endpoints[1].interface_id
    ) {
      throw inconsistentConnection()
    }
  }

  async function listConnections() {
    const rows = await readOnlyTransaction((transaction) =>
      createConnectionRepository(transaction).listConnections())
    return Object.freeze(rows.map(toSafeConnection))
  }

  async function listConnectionsPage(options) {
    const result = await readOnlyTransaction((transaction) =>
      createConnectionRepository(transaction).listConnectionsPage(options))
    return {
      items: Object.freeze(result.rows.map(toSafeConnection)),
      total: result.total,
    }
  }

  async function getConnection(connectionId) {
    if (typeof connectionId !== 'string' || !UUID_PATTERN.test(connectionId)) {
      throw invalidConnectionId()
    }

    const row = await readOnlyTransaction((transaction) =>
      createConnectionRepository(transaction).findConnectionById(connectionId))
    if (!row) throw connectionNotFound()
    return toSafeConnection(row)
  }

  async function createConnection(input, actorContext, requestId = null) {
    requireWriter(actorContext, isTrustedActor)
    assertInputObject(input, CREATE_FIELDS)
    for (const field of ['interfaceAId', 'interfaceBId']) {
      if (typeof input[field] !== 'string' || !UUID_PATTERN.test(input[field])) {
        throw invalidInput(`${field} must be a valid Interface UUID.`, 'INVALID_CONNECTION_INTERFACE_ID')
      }
    }
    if (input.interfaceAId.toLowerCase() === input.interfaceBId.toLowerCase()) {
      throw invalidInput('Connection endpoints must use different Interfaces.', 'CONNECTION_ENDPOINTS_MUST_DIFFER')
    }
    if (
      Object.hasOwn(input, 'description')
      && input.description !== null
      && typeof input.description !== 'string'
    ) {
      throw invalidInput('Connection description must be a string or null.', 'INVALID_CONNECTION_DESCRIPTION')
    }
    if (
      Object.hasOwn(input, 'verificationStatus')
      && !VERIFICATION_STATUSES.has(input.verificationStatus)
    ) {
      throw invalidInput('Verification status must be verified or unverified.', 'INVALID_CONNECTION_VERIFICATION_STATUS')
    }

    const verificationStatus = input.verificationStatus ?? 'unverified'
    const id = makeConnectionId()
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      throw new TypeError('Connection ID generator returned an invalid ID')
    }
    const interfaceIds = [input.interfaceAId, input.interfaceBId]
      .sort((first, second) => first.toLowerCase().localeCompare(second.toLowerCase()))

    try {
      return await integrityTransaction(async (transaction) => {
        const repository = createConnectionRepository(transaction)
        const interfaces = await repository.findInterfacesForCreate(interfaceIds)
        if (interfaces.length !== 2) {
          throw new AppError('An endpoint Interface was not found.', {
            statusCode: 404,
            code: 'INTERFACE_NOT_FOUND',
          })
        }
        if (interfaces.some((networkInterface) => !networkInterface.site_is_active)) {
          throw new AppError('Both endpoint Sites must be active.', {
            statusCode: 409,
            code: 'SITE_INACTIVE',
          })
        }
        if (interfaces.some((networkInterface) => networkInterface.device_status === 'maintenance')) {
          throw new AppError('A Device in maintenance cannot have a new Physical Connection.', {
            statusCode: 422,
            code: 'DEVICE_MAINTENANCE',
          })
        }
        if (interfaces.some((networkInterface) => networkInterface.device_status !== 'active')) {
          throw new AppError('An inactive Device cannot have a new Physical Connection.', {
            statusCode: 422,
            code: 'DEVICE_INACTIVE',
          })
        }

        const claims = await repository.findActiveClaims(interfaceIds)
        if (claims.length > 0) {
          throw new AppError('An endpoint Interface already has an active Physical Connection.', {
            statusCode: 409,
            code: 'INTERFACE_ALREADY_CONNECTED',
          })
        }

        const created = await repository.createPhysicalConnection({
          id,
          description: input.description ?? null,
          verificationStatus,
        })
        if (!created) {
          throw new AppError('Connection could not be created.', {
            statusCode: 500,
            code: 'CONNECTION_CREATE_FAILED',
          })
        }

        for (const [endpointRole, interfaceId] of [
          ['A', input.interfaceAId],
          ['B', input.interfaceBId],
        ]) {
          const endpoint = await repository.createConnectionEndpoint({
            connectionId: id,
            endpointRole,
            interfaceId,
          })
          if (!endpoint) {
            throw new AppError('Connection endpoint could not be created.', {
              statusCode: 500,
              code: 'CONNECTION_ENDPOINT_CREATE_FAILED',
            })
          }
        }
        for (const [endpointRole, interfaceId] of [
          ['A', input.interfaceAId],
          ['B', input.interfaceBId],
        ]) {
          const claim = await repository.createActiveClaim({
            connectionId: id,
            endpointRole,
            interfaceId,
          })
          if (!claim) {
            throw new AppError('Connection claim could not be created.', {
              statusCode: 500,
              code: 'CONNECTION_CLAIM_CREATE_FAILED',
            })
          }
        }

        await writeAudit(transaction, {
          type: 'connection.created',
          actorUserId: actorContext.userId,
          resourceId: id,
          requestId,
        })
        const row = await repository.findConnectionById(id)
        if (!row) throw inconsistentConnection()
        return toSafeConnection(row)
      }, { mapCommitError: mapConnectionCommitError })
    } catch (error) {
      throw mapConnectionIntegrityError(error)
    }
  }

  async function updateConnection(connectionId, input, actorContext, requestId = null) {
    requireWriter(actorContext, isTrustedActor)
    if (typeof connectionId !== 'string' || !UUID_PATTERN.test(connectionId)) {
      throw invalidConnectionId()
    }
    assertInputObject(input, new Set(['description', 'verificationStatus']))
    if (!Object.hasOwn(input, 'description') && !Object.hasOwn(input, 'verificationStatus')) {
      throw invalidInput('At least one Connection field is required.')
    }
    if (
      Object.hasOwn(input, 'description')
      && input.description !== null
      && typeof input.description !== 'string'
    ) {
      throw invalidInput('Connection description must be a string or null.', 'INVALID_CONNECTION_DESCRIPTION')
    }
    if (
      Object.hasOwn(input, 'verificationStatus')
      && !VERIFICATION_STATUSES.has(input.verificationStatus)
    ) {
      throw invalidInput('Verification status must be verified or unverified.', 'INVALID_CONNECTION_VERIFICATION_STATUS')
    }

    return integrityTransaction(async (transaction) => {
      const repository = createConnectionRepository(transaction)
      const current = await repository.findConnectionForUpdate(connectionId)
      if (!current) throw connectionNotFound()
      if (current.connection_type !== 'physical') throw logicalConnectionReadOnly()

      let changed = false
      if (
        Object.hasOwn(input, 'description')
        && current.description !== input.description
        && await repository.updateConnectionDescription(connectionId, input.description)
      ) {
        changed = true
      }
      if (
        Object.hasOwn(input, 'verificationStatus')
        && current.verification_status !== input.verificationStatus
        && await repository.updateConnectionVerificationStatus(connectionId, input.verificationStatus)
      ) {
        changed = true
      }
      if (changed) {
        await writeAudit(transaction, {
          type: 'connection.updated',
          actorUserId: actorContext.userId,
          resourceId: connectionId,
          requestId,
        })
      }

      const row = await repository.findConnectionById(connectionId)
      if (!row) throw inconsistentConnection()
      return toSafeConnection(row)
    })
  }

  async function endConnection(connectionId, actorContext, requestId = null) {
    requireWriter(actorContext, isTrustedActor)
    if (typeof connectionId !== 'string' || !UUID_PATTERN.test(connectionId)) {
      throw invalidConnectionId()
    }

    return integrityTransaction(async (transaction) => {
      const repository = createConnectionRepository(transaction)
      const connection = await repository.findConnectionForUpdate(connectionId)
      if (!connection) throw connectionNotFound()
      if (connection.connection_type !== 'physical') throw logicalConnectionReadOnly()
      if (connection.ended_at !== null) {
        throw new AppError('Connection has already ended.', {
          statusCode: 409,
          code: 'CONNECTION_ALREADY_ENDED',
        })
      }

      const endpoints = await repository.findConnectionEndpointIds(connectionId)
      assertPhysicalEndpoints(endpoints)
      const interfaceIds = [...new Set(endpoints.map(({ interface_id: interfaceId }) => interfaceId))]
        .sort((first, second) => first.toLowerCase().localeCompare(second.toLowerCase()))
      const interfaces = await repository.findInterfacesForUpdate(interfaceIds)
      if (interfaces.length !== 2) throw inconsistentConnection()

      const ended = await repository.endConnection(connectionId)
      if (!ended) {
        throw new AppError('Connection has already ended.', {
          statusCode: 409,
          code: 'CONNECTION_ALREADY_ENDED',
        })
      }
      const deletedClaims = await repository.deleteActiveClaims(connectionId)
      if (
        deletedClaims.length !== 2
        || !interfaceIds.every((interfaceId) =>
          deletedClaims.some(({ interface_id: claimedInterfaceId }) =>
            claimedInterfaceId === interfaceId))
      ) {
        throw inconsistentConnection()
      }

      await writeAudit(transaction, {
        type: 'connection.ended',
        actorUserId: actorContext.userId,
        resourceId: connectionId,
        requestId,
      })
      const row = await repository.findConnectionById(connectionId)
      if (!row) throw inconsistentConnection()
      return toSafeConnection(row)
    })
  }

  return Object.freeze({
    listConnections,
    listConnectionsPage,
    getConnection,
    createConnection,
    updateConnection,
    endConnection,
  })
}

export const connectionService = createConnectionService()
