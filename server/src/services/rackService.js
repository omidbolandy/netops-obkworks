import { randomUUID } from 'node:crypto'
import { withIntegrityTransaction, withReadOnlyTransaction } from '../database/connection.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { createRackRepository } from '../repositories/rackRepository.js'
import { AppError } from '../utils/AppError.js'
import { writeAuditEvent } from './auditWriter.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const CREATE_FIELDS = new Set(['siteId', 'code', 'name', 'capacityUnits', 'location'])
const UPDATE_FIELDS = new Set(['name', 'capacityUnits', 'location'])

function invalidInput(message, code = 'INVALID_RACK_INPUT') {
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

function databaseCause(error) {
  let current = error
  while (current && typeof current === 'object') {
    if (typeof current.code === 'string' && /^[0-9A-Z]{5}$/.test(current.code)) {
      return current
    }
    current = current.cause
  }
  return null
}

function mapIntegrityError(error) {
  const cause = databaseCause(error)
  let code
  let message
  if (cause?.code === '23514' && cause.constraint === 'ck_rack_placement_capacity') {
    code = 'RACK_CAPACITY_CONFLICT'
    message = 'Rack capacity cannot be reduced below an existing Placement.'
  } else if (cause?.code === '23P01' && cause.constraint === 'ex_rack_placements_no_overlap') {
    code = 'RACK_PLACEMENT_OVERLAP'
    message = 'The requested Rack units are already occupied.'
  } else if (cause?.code === '23503' && cause.constraint === 'fk_racks_site') {
    code = 'SITE_NOT_FOUND'
    message = 'Site was not found.'
  } else if (cause?.code === '23503' && cause.constraint === 'fk_rack_placements_rack') {
    code = 'RACK_NOT_FOUND'
    message = 'Rack was not found.'
  } else if (cause?.code === '23503' && cause.constraint === 'fk_rack_placements_device') {
    code = 'DEVICE_NOT_FOUND'
    message = 'Device was not found.'
  }
  return code
    ? new AppError(message, { statusCode: 409, code })
    : error
}

function mapCommitError(error) {
  const mapped = mapIntegrityError(error)
  return mapped === error ? undefined : mapped
}

function toSafeRack(row) {
  return Object.freeze({
    id: row.id,
    site: Object.freeze({
      id: row.site_id,
      code: row.site_code,
      displayName: row.site_display_name,
      isActive: row.site_is_active,
    }),
    code: row.code,
    name: row.name,
    capacityUnits: row.capacity_units,
    location: row.location,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })
}

export function createRackService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  makeRackId = randomUUID,
} = {}) {
  async function listRacks() {
    const rows = await readOnlyTransaction((transaction) =>
      createRackRepository(transaction).listRacks())
    return Object.freeze(rows.map(toSafeRack))
  }

  async function listRacksPage(options) {
    const result = await readOnlyTransaction((transaction) =>
      createRackRepository(transaction).listRacksPage(options))
    return {
      items: Object.freeze(result.rows.map(toSafeRack)),
      total: result.total,
    }
  }

  async function getRack(rackId) {
    if (typeof rackId !== 'string' || !UUID_PATTERN.test(rackId)) {
      throw new AppError('Rack ID is invalid', {
        statusCode: 422,
        code: 'INVALID_RACK_ID',
      })
    }

    const row = await readOnlyTransaction((transaction) =>
      createRackRepository(transaction).findRackById(rackId))
    if (!row) {
      throw new AppError('Rack was not found', {
        statusCode: 404,
        code: 'RACK_NOT_FOUND',
      })
    }
    return toSafeRack(row)
  }

  async function createRack(input, actorContext, requestId = null) {
    requireWriter(actorContext, isTrustedActor)
    assertInputObject(input, CREATE_FIELDS)
    if (typeof input.siteId !== 'string' || !UUID_PATTERN.test(input.siteId)) {
      throw invalidInput('Site ID is invalid.', 'INVALID_SITE_ID')
    }
    if (typeof input.code !== 'string' || !input.code.trim()) {
      throw invalidInput('Rack code is required.', 'INVALID_RACK_CODE')
    }
    if (typeof input.name !== 'string' || !input.name.trim()) {
      throw invalidInput('Rack name is required.', 'INVALID_RACK_NAME')
    }
    if (!Number.isSafeInteger(input.capacityUnits) || input.capacityUnits < 1) {
      throw invalidInput('Rack capacity must be a positive integer.', 'INVALID_RACK_CAPACITY')
    }
    if (
      Object.hasOwn(input, 'location')
      && input.location !== null
      && typeof input.location !== 'string'
    ) {
      throw invalidInput('Rack location must be a string or null.', 'INVALID_RACK_LOCATION')
    }

    const id = makeRackId()
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      throw new TypeError('Rack ID generator returned an invalid ID')
    }

    try {
      return await integrityTransaction(async (transaction) => {
        const repository = createRackRepository(transaction)
        const site = await repository.findSiteForCreate(input.siteId)
        if (!site) {
          throw new AppError('Site was not found.', {
            statusCode: 404,
            code: 'SITE_NOT_FOUND',
          })
        }
        if (!site.is_active) {
          throw new AppError('Rack creation requires an active Site.', {
            statusCode: 409,
            code: 'SITE_INACTIVE',
          })
        }

        await repository.createRack({
          id,
          siteId: input.siteId,
          code: input.code,
          name: input.name.trim(),
          capacityUnits: input.capacityUnits,
          location: input.location ?? null,
        })
        await writeAudit(transaction, {
          type: 'rack.created',
          actorUserId: actorContext.userId,
          resourceId: id,
          requestId,
        })
        return toSafeRack(await repository.findRackById(id))
      }, { mapCommitError })
    } catch (error) {
      throw mapIntegrityError(error)
    }
  }

  async function updateRack(rackId, input, actorContext, requestId = null) {
    requireWriter(actorContext, isTrustedActor)
    if (typeof rackId !== 'string' || !UUID_PATTERN.test(rackId)) {
      throw new AppError('Rack ID is invalid', {
        statusCode: 422,
        code: 'INVALID_RACK_ID',
      })
    }
    assertInputObject(input, UPDATE_FIELDS)
    if (Object.keys(input).length === 0) {
      throw invalidInput('At least one mutable Rack field is required.')
    }

    const updates = { ...input }
    if (Object.hasOwn(input, 'name')) {
      if (typeof input.name !== 'string' || !input.name.trim()) {
        throw invalidInput('Rack name is required.', 'INVALID_RACK_NAME')
      }
      updates.name = input.name.trim()
    }
    if (
      Object.hasOwn(input, 'capacityUnits')
      && (!Number.isSafeInteger(input.capacityUnits) || input.capacityUnits < 1)
    ) {
      throw invalidInput('Rack capacity must be a positive integer.', 'INVALID_RACK_CAPACITY')
    }
    if (
      Object.hasOwn(input, 'location')
      && input.location !== null
      && typeof input.location !== 'string'
    ) {
      throw invalidInput('Rack location must be a string or null.', 'INVALID_RACK_LOCATION')
    }

    try {
      return await integrityTransaction(async (transaction) => {
        const repository = createRackRepository(transaction)
        const rack = await repository.findRackForUpdate(rackId)
        if (!rack) {
          throw new AppError('Rack was not found', {
            statusCode: 404,
            code: 'RACK_NOT_FOUND',
          })
        }
        if (
          Object.hasOwn(updates, 'capacityUnits')
          && updates.capacityUnits !== rack.capacity_units
        ) {
          const maximumEndUnit = await repository.findMaximumPlacementEndUnit(rackId)
          if (maximumEndUnit !== null && maximumEndUnit > updates.capacityUnits) {
            throw new AppError('Rack capacity cannot be reduced below an existing Placement.', {
              statusCode: 409,
              code: 'RACK_CAPACITY_CONFLICT',
            })
          }
        }

        const updated = await repository.updateRack(rackId, updates)
        if (updated) {
          await writeAudit(transaction, {
            type: 'rack.updated',
            actorUserId: actorContext.userId,
            resourceId: rackId,
            requestId,
          })
        }
        return toSafeRack(await repository.findRackById(rackId))
      }, { mapCommitError })
    } catch (error) {
      throw mapIntegrityError(error)
    }
  }

  return Object.freeze({ listRacks, listRacksPage, getRack, createRack, updateRack })
}

export const rackService = createRackService()
