import { Router } from 'express'
import { rackPlacementController } from '../controllers/rackPlacementController.js'
import { validateInventoryListQuery, validateInventoryLookupQuery } from '../validation/inventoryListQuery.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function validateRackPlacementIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'rackPlacementId')
    || typeof params.rackPlacementId !== 'string'
    || !UUID_PATTERN.test(params.rackPlacementId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'rackPlacementId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { rackPlacementId: params.rackPlacementId }, issues: [] }
}

function validateCreateBody(body) {
  const allowedFields = new Set(['rackId', 'deviceId', 'startUnit', 'endUnit'])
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
  if (typeof body.rackId !== 'string' || !UUID_PATTERN.test(body.rackId)) {
    issues.push({ field: 'rackId', message: 'Must be a valid UUID' })
  }
  if (typeof body.deviceId !== 'string' || !UUID_PATTERN.test(body.deviceId)) {
    issues.push({ field: 'deviceId', message: 'Must be a valid UUID' })
  }
  if (!Number.isSafeInteger(body.startUnit) || body.startUnit < 1) {
    issues.push({ field: 'startUnit', message: 'Must be a positive integer' })
  }
  if (!Number.isSafeInteger(body.endUnit) || body.endUnit < 1) {
    issues.push({ field: 'endUnit', message: 'Must be a positive integer' })
  } else if (Number.isSafeInteger(body.startUnit) && body.endUnit < body.startUnit) {
    issues.push({ field: 'endUnit', message: 'Must be no lower than startUnit' })
  }
  return {
    value: issues.length ? undefined : {
      rackId: body.rackId,
      deviceId: body.deviceId,
      startUnit: body.startUnit,
      endUnit: body.endUnit,
    },
    issues,
  }
}

function validateEmptyBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Must not contain fields' }],
    }
  }
  return { value: {}, issues: [] }
}

function requireJson(request, _response, next) {
  if (!request.is('application/json')) {
    next(new AppError('Rack Placement requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

const rackPlacementRoutes = Router()
const requireRackPlacementRead = createAuthorize('rackPlacements', 'read')
const requireRackPlacementCreate = createAuthorize('rackPlacements', 'create')
const requireRackPlacementUpdate = createAuthorize('rackPlacements', 'update')

rackPlacementRoutes.get(
  '/',
  requireSession,
  requireRackPlacementRead,
  validateRequest({ query: validateInventoryListQuery }),
  rackPlacementController.listRackPlacementsPage,
)
rackPlacementRoutes.get(
  '/lookup',
  requireSession,
  requireRackPlacementRead,
  validateRequest({ query: validateInventoryLookupQuery }),
  rackPlacementController.listRackPlacements,
)
rackPlacementRoutes.get(
  '/:rackPlacementId',
  requireSession,
  requireRackPlacementRead,
  validateRequest({ params: validateRackPlacementIdParams }),
  rackPlacementController.getRackPlacement,
)
rackPlacementRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireRackPlacementCreate,
  requireJson,
  validateRequest({ body: validateCreateBody }),
  rackPlacementController.createRackPlacement,
)
rackPlacementRoutes.post(
  '/:rackPlacementId/end',
  requireSession,
  requireCsrf,
  requireRackPlacementUpdate,
  requireJson,
  validateRequest({
    params: validateRackPlacementIdParams,
    body: validateEmptyBody,
  }),
  rackPlacementController.endRackPlacement,
)

export default rackPlacementRoutes
