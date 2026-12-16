import { Router } from 'express'
import { rackController } from '../controllers/rackController.js'
import { validateInventoryListQuery, validateInventoryLookupQuery } from '../validation/inventoryListQuery.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function validateRackIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'rackId')
    || typeof params.rackId !== 'string'
    || !UUID_PATTERN.test(params.rackId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'rackId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { rackId: params.rackId }, issues: [] }
}

function validateCreateBody(body) {
  const allowedFields = new Set(['siteId', 'code', 'name', 'capacityUnits', 'location'])
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).some((key) => !allowedFields.has(key))
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Contains unsupported fields' }],
    }
  }
  const issues = []
  if (typeof body.siteId !== 'string' || !UUID_PATTERN.test(body.siteId)) {
    issues.push({ field: 'siteId', message: 'Must be a valid UUID' })
  }
  if (typeof body.code !== 'string' || !body.code.trim()) {
    issues.push({ field: 'code', message: 'Required' })
  }
  if (typeof body.name !== 'string' || !body.name.trim()) {
    issues.push({ field: 'name', message: 'Required' })
  }
  if (!Number.isSafeInteger(body.capacityUnits) || body.capacityUnits < 1) {
    issues.push({ field: 'capacityUnits', message: 'Must be a positive integer' })
  }
  if (
    Object.hasOwn(body, 'location')
    && body.location !== null
    && typeof body.location !== 'string'
  ) {
    issues.push({ field: 'location', message: 'Must be a string or null' })
  }
  return {
    value: issues.length ? undefined : {
      siteId: body.siteId,
      code: body.code,
      name: body.name,
      capacityUnits: body.capacityUnits,
      ...(Object.hasOwn(body, 'location') ? { location: body.location } : {}),
    },
    issues,
  }
}

function validateUpdateBody(body) {
  const allowedFields = new Set(['name', 'capacityUnits', 'location'])
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).some((key) => !allowedFields.has(key))
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Contains unsupported or immutable fields' }],
    }
  }
  const issues = []
  if (Object.hasOwn(body, 'name') && (typeof body.name !== 'string' || !body.name.trim())) {
    issues.push({ field: 'name', message: 'Must be a non-empty string' })
  }
  if (
    Object.hasOwn(body, 'capacityUnits')
    && (!Number.isSafeInteger(body.capacityUnits) || body.capacityUnits < 1)
  ) {
    issues.push({ field: 'capacityUnits', message: 'Must be a positive integer' })
  }
  if (
    Object.hasOwn(body, 'location')
    && body.location !== null
    && typeof body.location !== 'string'
  ) {
    issues.push({ field: 'location', message: 'Must be a string or null' })
  }
  return { value: issues.length ? undefined : body, issues }
}

function requireJson(request, _response, next) {
  if (!request.is('application/json')) {
    next(new AppError('Rack requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

const rackRoutes = Router()
const requireRackRead = createAuthorize('racks', 'read')
const requireRackCreate = createAuthorize('racks', 'create')
const requireRackUpdate = createAuthorize('racks', 'update')

rackRoutes.get(
  '/',
  requireSession,
  requireRackRead,
  validateRequest({ query: validateInventoryListQuery }),
  rackController.listRacksPage,
)
rackRoutes.get(
  '/lookup',
  requireSession,
  requireRackRead,
  validateRequest({ query: validateInventoryLookupQuery }),
  rackController.listRacks,
)
rackRoutes.get(
  '/:rackId',
  requireSession,
  requireRackRead,
  validateRequest({ params: validateRackIdParams }),
  rackController.getRack,
)
rackRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireRackCreate,
  requireJson,
  validateRequest({ body: validateCreateBody }),
  rackController.createRack,
)
rackRoutes.patch(
  '/:rackId',
  requireSession,
  requireCsrf,
  requireRackUpdate,
  requireJson,
  validateRequest({
    params: validateRackIdParams,
    body: validateUpdateBody,
  }),
  rackController.updateRack,
)

export default rackRoutes
