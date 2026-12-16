import { randomUUID } from 'node:crypto'
import { withIntegrityTransaction, withReadOnlyTransaction } from '../database/connection.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { createRackRepository } from '../repositories/rackRepository.js'
import { createRackPlacementRepository } from '../repositories/rackPlacementRepository.js'
import { AppError } from '../utils/AppError.js'
import { writeAuditEvent } from './auditWriter.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const CREATE_FIELDS = new Set(['rackId', 'deviceId', 'startUnit', 'endUnit'])

function invalidInput(message, code = 'INVALID_RACK_PLACEMENT_INPUT') {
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
  if (cause?.code === '23P01' && cause.constraint === 'ex_rack_placements_no_overlap') {
    code = 'RACK_PLACEMENT_OVERLAP'
    message = 'The requested Rack units are already occupied.'
  } else if (cause?.code === '23514' && cause.constraint === 'ck_rack_placement_capacity') {
    code = 'RACK_CAPACITY_EXCEEDED'
    message = 'The Placement exceeds Rack capacity.'
  } else if (cause?.code === '23503' && cause.constraint === 'fk_rack_placements_rack') {
    code = 'RACK_NOT_FOUND'
    message = 'Rack was not found.'
  } else if (cause?.code === '23503' && cause.constraint === 'fk_rack_placements_device') {
    code = 'RACK_DEVICE_SITE_MISMATCH'
    message = 'Device and Rack must belong to the same Site.'
  } else if (cause?.code === '23514' && cause.constraint === 'ck_rack_placements_occupied_interval') {
    code = 'INVALID_PLACEMENT_END_TIME'
    message = 'Placement end time must be later than its start time.'
  }
  return code
    ? new AppError(message, { statusCode: 409, code })
    : error
}

function mapCommitError(error) {
  const mapped = mapIntegrityError(error)
  return mapped === error ? undefined : mapped
}

function inconsistentRackPlacement() {
  return new AppError('Rack Placement relationship data is inconsistent', {
    statusCode: 500,
    code: 'RACK_PLACEMENT_INTEGRITY_ERROR',
  })
}

function toSafeRackPlacement(row) {
  if (
    typeof row.site_id !== 'string'
    || typeof row.site_code !== 'string'
    || typeof row.site_display_name !== 'string'
    || typeof row.rack_id !== 'string'
    || typeof row.rack_code !== 'string'
    || typeof row.rack_name !== 'string'
    || !Number.isSafeInteger(row.rack_capacity_units)
    || typeof row.device_id !== 'string'
    || typeof row.device_name !== 'string'
    || typeof row.device_status !== 'string'
  ) {
    throw inconsistentRackPlacement()
  }

  return Object.freeze({
    id: row.id,
    site: Object.freeze({
      id: row.site_id,
      code: row.site_code,
      displayName: row.site_display_name,
      isActive: row.site_is_active,
    }),
    rack: Object.freeze({
      id: row.rack_id,
      code: row.rack_code,
      name: row.rack_name,
      capacityUnits: row.rack_capacity_units,
    }),
    device: Object.freeze({
      id: row.device_id,
      name: row.device_name,
      hostname: row.device_hostname,
      status: row.device_status,
    }),
    startUnit: row.start_unit,
    endUnit: row.end_unit,
    occupiedFrom: row.occupied_from,
    occupiedTo: row.occupied_to,
    createdAt: row.created_at,
  })
}

export function createRackPlacementService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  makeRackPlacementId = randomUUID,
  now = () => new Date(),
} = {}) {
  async function listRackPlacements() {
    const rows = await readOnlyTransaction((transaction) =>
      createRackPlacementRepository(transaction).listRackPlacements())
    return Object.freeze(rows.map(toSafeRackPlacement))
  }

  async function listRackPlacementsPage(options) {
    const result = await readOnlyTransaction((transaction) =>
      createRackPlacementRepository(transaction).listRackPlacementsPage(options))
    return {
      items: Object.freeze(result.rows.map(toSafeRackPlacement)),
      total: result.total,
    }
  }

  async function getRackPlacement(rackPlacementId) {
    if (typeof rackPlacementId !== 'string' || !UUID_PATTERN.test(rackPlacementId)) {
      throw new AppError('Rack Placement ID is invalid', {
        statusCode: 422,
        code: 'INVALID_RACK_PLACEMENT_ID',
      })
    }

    const row = await readOnlyTransaction((transaction) =>
      createRackPlacementRepository(transaction).findRackPlacementById(rackPlacementId))
    if (!row) {
      throw new AppError('Rack Placement was not found', {
        statusCode: 404,
        code: 'RACK_PLACEMENT_NOT_FOUND',
      })
    }
    return toSafeRackPlacement(row)
  }

  async function createRackPlacement(input, actorContext, requestId = null) {
    requireWriter(actorContext, isTrustedActor)
    assertInputObject(input, CREATE_FIELDS)
    if (typeof input.rackId !== 'string' || !UUID_PATTERN.test(input.rackId)) {
      throw invalidInput('Rack ID is invalid.', 'INVALID_RACK_ID')
    }
    if (typeof input.deviceId !== 'string' || !UUID_PATTERN.test(input.deviceId)) {
      throw invalidInput('Device ID is invalid.', 'INVALID_DEVICE_ID')
    }
    if (!Number.isSafeInteger(input.startUnit) || input.startUnit < 1) {
      throw invalidInput('Start unit must be a positive integer.', 'INVALID_PLACEMENT_START_UNIT')
    }
    if (!Number.isSafeInteger(input.endUnit) || input.endUnit < input.startUnit) {
      throw invalidInput('End unit must be an integer no lower than the start unit.', 'INVALID_PLACEMENT_END_UNIT')
    }

    const id = makeRackPlacementId()
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      throw new TypeError('Rack Placement ID generator returned an invalid ID')
    }
    try {
      return await integrityTransaction(async (transaction) => {
        const rackRepository = createRackRepository(transaction)
        const placementRepository = createRackPlacementRepository(transaction)
        // Lock order: Site -> Rack -> Device; Site deactivation locks Site first.
        const site = await placementRepository.findSiteForRackCreate(input.rackId)
        if (!site) {
          throw new AppError('Rack was not found.', {
            statusCode: 404,
            code: 'RACK_NOT_FOUND',
          })
        }
        if (!site.is_active) {
          throw new AppError('Placement creation requires an active Site.', {
            statusCode: 409,
            code: 'SITE_INACTIVE',
          })
        }

        const rack = await rackRepository.findRackForUpdate(input.rackId)
        if (!rack) {
          throw new AppError('Rack was not found.', {
            statusCode: 404,
            code: 'RACK_NOT_FOUND',
          })
        }
        if (!rack.site_is_active) {
          throw new AppError('Placement creation requires an active Site.', {
            statusCode: 409,
            code: 'SITE_INACTIVE',
          })
        }
        if (input.endUnit > rack.capacity_units) {
          throw new AppError('Placement exceeds Rack capacity.', {
            statusCode: 409,
            code: 'RACK_CAPACITY_EXCEEDED',
          })
        }

        const device = await placementRepository.findDeviceForCreate(input.deviceId)
        if (!device) {
          throw new AppError('Device was not found.', {
            statusCode: 404,
            code: 'DEVICE_NOT_FOUND',
          })
        }
        if (device.site_id !== rack.site_id) {
          throw new AppError('Device and Rack must belong to the same Site.', {
            statusCode: 409,
            code: 'RACK_DEVICE_SITE_MISMATCH',
          })
        }
        if (device.status === 'inactive') {
          throw new AppError('Placement creation is not allowed for an inactive Device.', {
            statusCode: 409,
            code: 'DEVICE_INACTIVE',
          })
        }

        const occupiedFrom = now()
        if (!(occupiedFrom instanceof Date) || Number.isNaN(occupiedFrom.getTime())) {
          throw new TypeError('Placement timestamp generator returned an invalid Date')
        }
        if (await placementRepository.findOverlappingRackPlacement(
          input.rackId,
          input.startUnit,
          input.endUnit,
          occupiedFrom,
        )) {
          throw new AppError('The requested Rack units are already occupied.', {
            statusCode: 409,
            code: 'RACK_PLACEMENT_OVERLAP',
          })
        }
        if (await placementRepository.findOverlappingDevicePlacement(input.deviceId, occupiedFrom)) {
          throw new AppError('Device already has an overlapping Placement.', {
            statusCode: 409,
            code: 'DEVICE_PLACEMENT_OVERLAP',
          })
        }

        await placementRepository.createRackPlacement({
          id,
          siteId: rack.site_id,
          rackId: input.rackId,
          deviceId: input.deviceId,
          startUnit: input.startUnit,
          endUnit: input.endUnit,
          occupiedFrom,
        })
        await writeAudit(transaction, {
          type: 'rack_placement.created',
          actorUserId: actorContext.userId,
          resourceId: id,
          requestId,
        })
        return toSafeRackPlacement(await placementRepository.findRackPlacementById(id))
      }, { mapCommitError })
    } catch (error) {
      throw mapIntegrityError(error)
    }
  }

  async function endRackPlacement(rackPlacementId, actorContext, requestId = null) {
    requireWriter(actorContext, isTrustedActor)
    if (typeof rackPlacementId !== 'string' || !UUID_PATTERN.test(rackPlacementId)) {
      throw new AppError('Rack Placement ID is invalid', {
        statusCode: 422,
        code: 'INVALID_RACK_PLACEMENT_ID',
      })
    }

    try {
      return await integrityTransaction(async (transaction) => {
        const rackRepository = createRackRepository(transaction)
        const placementRepository = createRackPlacementRepository(transaction)
        const reference = await placementRepository.findRackPlacementReference(rackPlacementId)
        if (!reference) {
          throw new AppError('Rack Placement was not found', {
            statusCode: 404,
            code: 'RACK_PLACEMENT_NOT_FOUND',
          })
        }

        const rack = await rackRepository.findRackForUpdate(reference.rack_id)
        if (!rack) {
          throw new AppError('Rack was not found.', {
            statusCode: 404,
            code: 'RACK_NOT_FOUND',
          })
        }
        const placement = await placementRepository.findRackPlacementForUpdate(rackPlacementId)
        if (!placement) {
          throw new AppError('Rack Placement was not found', {
            statusCode: 404,
            code: 'RACK_PLACEMENT_NOT_FOUND',
          })
        }
        if (placement.occupied_to !== null) {
          throw new AppError('Rack Placement has already ended.', {
            statusCode: 409,
            code: 'RACK_PLACEMENT_ALREADY_ENDED',
          })
        }
        const occupiedTo = now()
        if (!(occupiedTo instanceof Date) || Number.isNaN(occupiedTo.getTime())) {
          throw new TypeError('Placement timestamp generator returned an invalid Date')
        }
        const occupiedFrom = placement.occupied_from instanceof Date
          ? placement.occupied_from
          : new Date(placement.occupied_from)
        if (Number.isNaN(occupiedFrom.getTime()) || occupiedTo <= occupiedFrom) {
          throw new AppError('Placement end time must be later than its start time.', {
            statusCode: 409,
            code: 'INVALID_PLACEMENT_END_TIME',
          })
        }

        await placementRepository.endRackPlacement(rackPlacementId, occupiedTo)
        await writeAudit(transaction, {
          type: 'rack_placement.ended',
          actorUserId: actorContext.userId,
          resourceId: rackPlacementId,
          requestId,
        })
        return toSafeRackPlacement(await placementRepository.findRackPlacementById(rackPlacementId))
      }, { mapCommitError })
    } catch (error) {
      throw mapIntegrityError(error)
    }
  }

  return Object.freeze({
    listRackPlacements,
    listRackPlacementsPage,
    getRackPlacement,
    createRackPlacement,
    endRackPlacement,
  })
}

export const rackPlacementService = createRackPlacementService()
