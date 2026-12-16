import { randomUUID } from 'node:crypto'
import {
  withIntegrityTransaction,
  withReadOnlyTransaction,
} from '../database/connection.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { createInterfaceVlanMembershipRepository } from '../repositories/interfaceVlanMembershipRepository.js'
import { AppError } from '../utils/AppError.js'
import { writeAuditEvent } from './auditWriter.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const MEMBERSHIP_MODES = new Set(['access', 'tagged', 'native'])
const MEMBERSHIP_UNIQUE_CONSTRAINTS = new Map([
  [
    'uq_interface_vlan_memberships_interface_vlan',
    {
      code: 'INTERFACE_VLAN_MEMBERSHIP_ALREADY_EXISTS',
      message: 'A Membership for this Interface and VLAN already exists.',
    },
  ],
  [
    'pi_interface_vlan_memberships_access',
    {
      code: 'INTERFACE_VLAN_ACCESS_MEMBERSHIP_CONFLICT',
      message: 'The Interface already has an Access Membership.',
    },
  ],
  [
    'pi_interface_vlan_memberships_native',
    {
      code: 'INTERFACE_VLAN_NATIVE_MEMBERSHIP_CONFLICT',
      message: 'The Interface already has a Native Membership.',
    },
  ],
])
const MEMBERSHIP_FOREIGN_KEYS = new Set([
  'fk_interface_vlan_memberships_interface',
  'fk_interface_vlan_memberships_vlan',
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

function mapImmediateMembershipIntegrityError(error) {
  let databaseError = error
  while (databaseError?.cause) databaseError = databaseError.cause
  if (databaseError?.code === '23505') {
    const conflict = MEMBERSHIP_UNIQUE_CONSTRAINTS.get(databaseError.constraint)
    if (conflict) {
      return new AppError(conflict.message, { statusCode: 409, code: conflict.code })
    }
  }
  if (databaseError?.code === '23503' && MEMBERSHIP_FOREIGN_KEYS.has(databaseError.constraint)) {
    return new AppError('The selected Interface and VLAN ownership could not be preserved.', {
      statusCode: 409,
      code: 'INTERFACE_VLAN_MEMBERSHIP_REFERENCE_CONFLICT',
    })
  }
  return error
}

function inconsistentMembership() {
  return new AppError('Interface VLAN Membership relationship data is inconsistent', {
    statusCode: 500,
    code: 'INTERFACE_VLAN_MEMBERSHIP_INTEGRITY_ERROR',
  })
}

function parseCreatedAt(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  if (typeof value !== 'string') return null

  const createdAt = new Date(value)
  return Number.isNaN(createdAt.getTime()) ? null : createdAt
}

function toSafeMembership(row) {
  const createdAt = parseCreatedAt(row.created_at)
  if (
    typeof row.site_id !== 'string'
    || typeof row.site_code !== 'string'
    || typeof row.site_display_name !== 'string'
    || typeof row.interface_id !== 'string'
    || typeof row.interface_name !== 'string'
    || (row.interface_vlan_mode !== null
      && !['access', 'trunk'].includes(row.interface_vlan_mode))
    || typeof row.device_id !== 'string'
    || typeof row.device_name !== 'string'
    || typeof row.device_status !== 'string'
    || typeof row.vlan_id !== 'string'
    || !Number.isInteger(row.vlan_number)
    || row.vlan_number < 1
    || row.vlan_number > 4094
    || typeof row.vlan_name !== 'string'
    || !MEMBERSHIP_MODES.has(row.membership_mode)
    || !createdAt
  ) {
    throw inconsistentMembership()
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
      vlanMode: row.interface_vlan_mode,
      device: Object.freeze({
        id: row.device_id,
        name: row.device_name,
        hostname: row.device_hostname,
        status: row.device_status,
      }),
    }),
    vlan: Object.freeze({
      id: row.vlan_id,
      vlanNumber: row.vlan_number,
      name: row.vlan_name,
      description: row.vlan_description,
    }),
    membershipMode: row.membership_mode,
    createdAt,
  })
}

export function createInterfaceVlanMembershipService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  makeMembershipId = randomUUID,
} = {}) {
  function requireMembershipWriter(actorContext, action) {
    if (!isTrustedActor(actorContext)) {
      throw new AppError('Authentication is required', {
        statusCode: 401,
        code: 'AUTHENTICATION_REQUIRED',
      })
    }
    if (
      !['admin', 'network-engineer'].includes(actorContext.role)
      || !['create', 'update', 'remove'].includes(action)
    ) {
      throw new AppError('The requested operation is not permitted', {
        statusCode: 403,
        code: 'FORBIDDEN',
      })
    }
  }

  function invalidInput(message, code = 'INVALID_INTERFACE_VLAN_MEMBERSHIP_INPUT') {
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

  function validateMembershipId(membershipId) {
    if (typeof membershipId !== 'string' || !UUID_PATTERN.test(membershipId)) {
      throw new AppError('Interface VLAN Membership ID is invalid', {
        statusCode: 422,
        code: 'INVALID_INTERFACE_VLAN_MEMBERSHIP_ID',
      })
    }
  }

  function notFoundMembership() {
    return new AppError('Interface VLAN Membership was not found', {
      statusCode: 404,
      code: 'INTERFACE_VLAN_MEMBERSHIP_NOT_FOUND',
    })
  }

  function runIntegrityTransaction(operation) {
    return integrityTransaction(operation, { mapCommitError: mapVlanIntegrityCommitError })
  }

  async function mapImmediateErrors(operation) {
    try {
      return await operation()
    } catch (error) {
      throw mapImmediateMembershipIntegrityError(error)
    }
  }

  async function findCurrentMembership(repository, membershipId) {
    const row = await repository.findInterfaceVlanMembershipById(membershipId)
    if (!row) throw notFoundMembership()
    return toSafeMembership(row)
  }

  async function listInterfaceVlanMemberships() {
    const rows = await readOnlyTransaction((transaction) =>
      createInterfaceVlanMembershipRepository(transaction).listInterfaceVlanMemberships())
    return Object.freeze(rows.map(toSafeMembership))
  }

  async function listInterfaceVlanMembershipsPage(options) {
    const result = await readOnlyTransaction((transaction) =>
      createInterfaceVlanMembershipRepository(transaction).listInterfaceVlanMembershipsPage(options))
    return {
      items: Object.freeze(result.rows.map(toSafeMembership)),
      total: result.total,
    }
  }

  async function getInterfaceVlanMembership(membershipId) {
    validateMembershipId(membershipId)

    const row = await readOnlyTransaction((transaction) =>
      createInterfaceVlanMembershipRepository(transaction)
        .findInterfaceVlanMembershipById(membershipId))
    if (!row) {
      throw new AppError('Interface VLAN Membership was not found', {
        statusCode: 404,
        code: 'INTERFACE_VLAN_MEMBERSHIP_NOT_FOUND',
      })
    }
    return toSafeMembership(row)
  }

  async function createInterfaceVlanMembership(input, actorContext, requestId = null) {
    requireMembershipWriter(actorContext, 'create')
    assertInputObject(input, new Set(['interfaceId', 'vlanId', 'membershipMode']))
    for (const field of ['interfaceId', 'vlanId']) {
      if (typeof input[field] !== 'string' || !UUID_PATTERN.test(input[field])) {
        const fieldCode = field === 'interfaceId' ? 'INTERFACE_ID' : 'VLAN_ID'
        throw invalidInput(
          `${field} must be a valid UUID.`,
          `INVALID_INTERFACE_VLAN_MEMBERSHIP_${fieldCode}`,
        )
      }
    }
    if (!MEMBERSHIP_MODES.has(input.membershipMode)) {
      throw invalidInput(
        'Membership mode must be access, tagged, or native.',
        'INVALID_INTERFACE_VLAN_MEMBERSHIP_MODE',
      )
    }

    const id = makeMembershipId()
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      throw new TypeError('Interface VLAN Membership ID generator returned an invalid ID')
    }

    return mapImmediateErrors(() => runIntegrityTransaction(async (transaction) => {
      const repository = createInterfaceVlanMembershipRepository(transaction)
      const networkInterface = await repository.findInterfaceForCreate(input.interfaceId)
      if (!networkInterface) {
        throw new AppError('The selected Interface was not found.', {
          statusCode: 422,
          code: 'INTERFACE_VLAN_MEMBERSHIP_INTERFACE_NOT_FOUND',
        })
      }
      if (!networkInterface.site_is_active) {
        throw new AppError('Memberships cannot be created under an inactive Site.', {
          statusCode: 409,
          code: 'SITE_INACTIVE',
        })
      }
      if (networkInterface.device_status === 'inactive') {
        throw new AppError('The selected Device is inactive.', {
          statusCode: 422,
          code: 'INTERFACE_VLAN_MEMBERSHIP_DEVICE_INACTIVE',
        })
      }
      if (!await repository.findVlanForCreate(networkInterface.site_id, input.vlanId)) {
        throw new AppError('The selected VLAN was not found at the Interface Site.', {
          statusCode: 422,
          code: 'INTERFACE_VLAN_MEMBERSHIP_VLAN_NOT_FOUND',
        })
      }

      const created = await repository.createInterfaceVlanMembership({
        id,
        siteId: networkInterface.site_id,
        interfaceId: input.interfaceId,
        vlanId: input.vlanId,
        membershipMode: input.membershipMode,
      })
      if (!created) {
        throw new AppError('Interface VLAN Membership could not be created.', {
          statusCode: 500,
          code: 'INTERFACE_VLAN_MEMBERSHIP_CREATE_FAILED',
        })
      }

      await writeAudit(transaction, {
        type: 'interface_vlan_membership.created',
        actorUserId: actorContext.userId,
        resourceId: id,
        requestId,
      })
      return findCurrentMembership(repository, id)
    }))
  }

  async function updateInterfaceVlanMembership(membershipId, input, actorContext, requestId = null) {
    requireMembershipWriter(actorContext, 'update')
    validateMembershipId(membershipId)
    assertInputObject(input, new Set(['membershipMode']))
    if (!MEMBERSHIP_MODES.has(input.membershipMode)) {
      throw invalidInput(
        'Membership mode must be access, tagged, or native.',
        'INVALID_INTERFACE_VLAN_MEMBERSHIP_MODE',
      )
    }

    return mapImmediateErrors(() => runIntegrityTransaction(async (transaction) => {
      const repository = createInterfaceVlanMembershipRepository(transaction)
      const current = await repository.findInterfaceVlanMembershipForUpdate(membershipId)
      if (!current) throw notFoundMembership()
      if (current.membership_mode !== input.membershipMode) {
        await repository.updateInterfaceVlanMembershipMode(membershipId, input.membershipMode)
        await writeAudit(transaction, {
          type: 'interface_vlan_membership.updated',
          actorUserId: actorContext.userId,
          resourceId: membershipId,
          requestId,
        })
      }
      return findCurrentMembership(repository, membershipId)
    }))
  }

  async function removeInterfaceVlanMembership(membershipId, actorContext, requestId = null) {
    requireMembershipWriter(actorContext, 'remove')
    validateMembershipId(membershipId)

    return mapImmediateErrors(() => runIntegrityTransaction(async (transaction) => {
      const repository = createInterfaceVlanMembershipRepository(transaction)
      if (!await repository.findInterfaceVlanMembershipForUpdate(membershipId)) {
        throw notFoundMembership()
      }
      const removed = await repository.removeInterfaceVlanMembership(membershipId)
      if (!removed) throw notFoundMembership()
      await writeAudit(transaction, {
        type: 'interface_vlan_membership.removed',
        actorUserId: actorContext.userId,
        resourceId: membershipId,
        requestId,
      })
    }))
  }

  return Object.freeze({
    listInterfaceVlanMemberships,
    listInterfaceVlanMembershipsPage,
    getInterfaceVlanMembership,
    createInterfaceVlanMembership,
    updateInterfaceVlanMembership,
    removeInterfaceVlanMembership,
  })
}

export const interfaceVlanMembershipService = createInterfaceVlanMembershipService()
