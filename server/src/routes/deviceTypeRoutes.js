import { Router } from 'express'
import { deviceTypeController } from '../controllers/deviceTypeController.js'
import { validateUnscopedInventoryListQuery, validateInventoryLookupQuery } from '../validation/inventoryListQuery.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function validateDeviceTypeIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'deviceTypeId')
    || typeof params.deviceTypeId !== 'string'
    || !UUID_PATTERN.test(params.deviceTypeId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'deviceTypeId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { deviceTypeId: params.deviceTypeId }, issues: [] }
}

function validateCreateDeviceTypeBody(body) {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).some((key) => !['code', 'displayName'].includes(key))
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Contains unsupported fields' }],
    }
  }

  const issues = []
  if (typeof body.code !== 'string' || !body.code.trim()) {
    issues.push({ field: 'code', message: 'Required' })
  }
  if (typeof body.displayName !== 'string' || !body.displayName.trim()) {
    issues.push({ field: 'displayName', message: 'Required' })
  }
  return { value: { code: body.code, displayName: body.displayName }, issues }
}

function validateUpdateDeviceTypeBody(body) {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).some((key) => key !== 'displayName')
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Contains unsupported or immutable fields' }],
    }
  }

  if (typeof body.displayName !== 'string' || !body.displayName.trim()) {
    return {
      value: undefined,
      issues: [{ field: 'displayName', message: 'Required' }],
    }
  }
  return { value: { displayName: body.displayName }, issues: [] }
}

function validateEmptyBody(body) {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).length > 0
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Must not contain fields' }],
    }
  }
  return { value: {}, issues: [] }
}

function requireJson(request, _response, next) {
  if (!request.is('application/json')) {
    next(new AppError('Device Type requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

const deviceTypeRoutes = Router()
const requireDeviceTypeRead = createAuthorize('deviceTypes', 'read')
const requireDeviceTypeCreate = createAuthorize('deviceTypes', 'create')
const requireDeviceTypeUpdate = createAuthorize('deviceTypes', 'update')
const requireDeviceTypeDeactivate = createAuthorize('deviceTypes', 'deactivate')

deviceTypeRoutes.get(
  '/',
  requireSession,
  requireDeviceTypeRead,
  validateRequest({ query: validateUnscopedInventoryListQuery }),
  deviceTypeController.listDeviceTypesPage,
)
deviceTypeRoutes.get(
  '/lookup',
  requireSession,
  requireDeviceTypeRead,
  validateRequest({ query: validateInventoryLookupQuery }),
  deviceTypeController.listDeviceTypes,
)
deviceTypeRoutes.get(
  '/:deviceTypeId',
  requireSession,
  requireDeviceTypeRead,
  validateRequest({ params: validateDeviceTypeIdParams }),
  deviceTypeController.getDeviceType,
)
deviceTypeRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireDeviceTypeCreate,
  requireJson,
  validateRequest({ body: validateCreateDeviceTypeBody }),
  deviceTypeController.createDeviceType,
)
deviceTypeRoutes.patch(
  '/:deviceTypeId',
  requireSession,
  requireCsrf,
  requireDeviceTypeUpdate,
  requireJson,
  validateRequest({
    params: validateDeviceTypeIdParams,
    body: validateUpdateDeviceTypeBody,
  }),
  deviceTypeController.updateDeviceType,
)
deviceTypeRoutes.post(
  '/:deviceTypeId/deactivate',
  requireSession,
  requireCsrf,
  requireDeviceTypeDeactivate,
  requireJson,
  validateRequest({
    params: validateDeviceTypeIdParams,
    body: validateEmptyBody,
  }),
  deviceTypeController.deactivateDeviceType,
)

export default deviceTypeRoutes
