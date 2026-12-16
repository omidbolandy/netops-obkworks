import { randomUUID } from 'node:crypto'
import { withIntegrityTransaction, withReadOnlyTransaction } from '../database/connection.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { createVlanRepository } from '../repositories/vlanRepository.js'
import { AppError } from '../utils/AppError.js'
import { writeAuditEvent } from './auditWriter.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const MEMBERSHIP_MODES = new Set(['access', 'tagged', 'native'])
const UPDATE_FIELDS = new Set(['name', 'description'])

function inconsistentVlan() {
  return new AppError('VLAN relationship data is inconsistent', {
    statusCode: 500,
    code: 'VLAN_INTEGRITY_ERROR',
  })
}

function parseMembershipTimestamp(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  if (typeof value !== 'string') return null

  const timestamp = new Date(value)
  return Number.isNaN(timestamp.getTime()) ? null : timestamp
}

function toSafeMembership(membership) {
  const networkInterface = membership?.interface
  const device = networkInterface?.device
  const createdAt = parseMembershipTimestamp(membership?.createdAt)
  if (
    !membership
    || typeof membership.id !== 'string'
    || !MEMBERSHIP_MODES.has(membership.membershipMode)
    || !createdAt
    || typeof networkInterface?.id !== 'string'
    || typeof networkInterface.name !== 'string'
    || (networkInterface.vlanMode !== null
      && !['access', 'trunk'].includes(networkInterface.vlanMode))
    || typeof device?.id !== 'string'
    || typeof device.name !== 'string'
    || typeof device.status !== 'string'
  ) {
    throw inconsistentVlan()
  }

  return Object.freeze({
    id: membership.id,
    membershipMode: membership.membershipMode,
    createdAt,
    interface: Object.freeze({
      id: networkInterface.id,
      name: networkInterface.name,
      vlanMode: networkInterface.vlanMode,
      device: Object.freeze({
        id: device.id,
        name: device.name,
        hostname: device.hostname,
        status: device.status,
      }),
    }),
  })
}

function toSafeVlan(row) {
  if (
    typeof row.site_id !== 'string'
    || typeof row.site_code !== 'string'
    || typeof row.site_display_name !== 'string'
    || !Number.isInteger(row.vlan_number)
    || row.vlan_number < 1
    || row.vlan_number > 4094
    || typeof row.name !== 'string'
    || !Array.isArray(row.memberships)
  ) {
    throw inconsistentVlan()
  }

  return Object.freeze({
    id: row.id,
    site: Object.freeze({
      id: row.site_id,
      code: row.site_code,
      displayName: row.site_display_name,
      isActive: row.site_is_active,
    }),
    vlanNumber: row.vlan_number,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    memberships: Object.freeze(row.memberships.map(toSafeMembership)),
  })
}

export function createVlanService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  makeVlanId = randomUUID,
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

  function invalidInput(message, code = 'INVALID_VLAN_INPUT') {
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

  async function listVlans() {
    const rows = await readOnlyTransaction((transaction) =>
      createVlanRepository(transaction).listVlans())
    return Object.freeze(rows.map(toSafeVlan))
  }

  async function listVlansPage(options) {
    const result = await readOnlyTransaction((transaction) =>
      createVlanRepository(transaction).listVlansPage(options))
    return {
      items: Object.freeze(result.rows.map(toSafeVlan)),
      total: result.total,
    }
  }

  async function getVlan(vlanId) {
    if (typeof vlanId !== 'string' || !UUID_PATTERN.test(vlanId)) {
      throw new AppError('VLAN ID is invalid', {
        statusCode: 422,
        code: 'INVALID_VLAN_ID',
      })
    }

    const row = await readOnlyTransaction((transaction) =>
      createVlanRepository(transaction).findVlanById(vlanId))
    if (!row) {
      throw new AppError('VLAN was not found', {
        statusCode: 404,
        code: 'VLAN_NOT_FOUND',
      })
    }
    return toSafeVlan(row)
  }

  async function createVlan(input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    assertInputObject(input, new Set(['siteId', 'vlanNumber', 'name', 'description']))
    if (typeof input.siteId !== 'string' || !UUID_PATTERN.test(input.siteId)) {
      throw invalidInput('A valid Site ID is required.', 'INVALID_VLAN_SITE_ID')
    }
    if (!Number.isInteger(input.vlanNumber) || input.vlanNumber < 1 || input.vlanNumber > 4094) {
      throw invalidInput('VLAN number must be an integer from 1 through 4094.', 'INVALID_VLAN_NUMBER')
    }
    if (typeof input.name !== 'string' || !input.name.trim()) {
      throw invalidInput('VLAN name is required.', 'INVALID_VLAN_NAME')
    }
    if (
      Object.hasOwn(input, 'description')
      && input.description !== null
      && typeof input.description !== 'string'
    ) {
      throw invalidInput('VLAN description must be a string or null.', 'INVALID_VLAN_DESCRIPTION')
    }

    const id = makeVlanId()
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      throw new TypeError('VLAN ID generator returned an invalid ID')
    }

    return integrityTransaction(async (transaction) => {
      const repository = createVlanRepository(transaction)
      const site = await repository.findSiteForCreate(input.siteId)
      if (!site) {
        throw new AppError('The selected Site was not found.', {
          statusCode: 422,
          code: 'VLAN_SITE_NOT_FOUND',
        })
      }
      if (!site.is_active) {
        throw new AppError('VLANs cannot be created under an inactive Site.', {
          statusCode: 409,
          code: 'SITE_INACTIVE',
        })
      }

      const created = await repository.createVlan({
        id,
        siteId: site.id,
        vlanNumber: input.vlanNumber,
        name: input.name.trim(),
        description: input.description ?? null,
      })
      if (!created) {
        throw new AppError('A VLAN with this number already exists at the Site.', {
          statusCode: 409,
          code: 'VLAN_NUMBER_ALREADY_EXISTS',
        })
      }

      await writeAudit(transaction, {
        type: 'vlan.created',
        actorUserId: actorContext.userId,
        resourceId: id,
        requestId,
      })
      return toSafeVlan(await repository.findVlanById(id))
    })
  }

  async function updateVlan(vlanId, input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    if (typeof vlanId !== 'string' || !UUID_PATTERN.test(vlanId)) {
      throw new AppError('VLAN ID is invalid', {
        statusCode: 422,
        code: 'INVALID_VLAN_ID',
      })
    }
    assertInputObject(input, UPDATE_FIELDS)
    if (Object.keys(input).length === 0) {
      throw invalidInput('At least one mutable VLAN field is required.')
    }

    const updates = { ...input }
    if (Object.hasOwn(input, 'name')) {
      if (typeof input.name !== 'string' || !input.name.trim()) {
        throw invalidInput('VLAN name is required.', 'INVALID_VLAN_NAME')
      }
      updates.name = input.name.trim()
    }
    if (
      Object.hasOwn(input, 'description')
      && input.description !== null
      && typeof input.description !== 'string'
    ) {
      throw invalidInput('VLAN description must be a string or null.', 'INVALID_VLAN_DESCRIPTION')
    }

    return integrityTransaction(async (transaction) => {
      const repository = createVlanRepository(transaction)
      if (!await repository.findVlanForUpdate(vlanId)) {
        throw new AppError('VLAN was not found', {
          statusCode: 404,
          code: 'VLAN_NOT_FOUND',
        })
      }

      const updated = await repository.updateVlan(vlanId, updates)
      if (updated) {
        await writeAudit(transaction, {
          type: 'vlan.updated',
          actorUserId: actorContext.userId,
          resourceId: vlanId,
          requestId,
        })
      }
      return toSafeVlan(await repository.findVlanById(vlanId))
    })
  }

  return Object.freeze({ listVlans, listVlansPage, getVlan, createVlan, updateVlan })
}

export const vlanService = createVlanService()
