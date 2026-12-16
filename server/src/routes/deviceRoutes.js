import { Router } from 'express'
import { deviceController } from '../controllers/deviceController.js'
import { validateInventoryListQuery, validateInventoryLookupQuery } from '../validation/inventoryListQuery.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const DEVICE_STATUSES = new Set(['active', 'inactive', 'maintenance'])

function validateDeviceIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'deviceId')
    || typeof params.deviceId !== 'string'
    || !UUID_PATTERN.test(params.deviceId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'deviceId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { deviceId: params.deviceId }, issues: [] }
}

function validateCreateDeviceBody(body) {
  const allowedFields = new Set([
    'siteId',
    'deviceTypeId',
    'name',
    'hostname',
    'manufacturer',
    'model',
    'serialNumber',
  ])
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
  for (const field of ['siteId', 'deviceTypeId']) {
    if (typeof body[field] !== 'string' || !UUID_PATTERN.test(body[field])) {
      issues.push({ field, message: 'Must be a valid UUID' })
    }
  }
  if (typeof body.name !== 'string' || !body.name.trim()) {
    issues.push({ field: 'name', message: 'Required' })
  }
  for (const field of ['hostname', 'manufacturer', 'model', 'serialNumber']) {
    if (Object.hasOwn(body, field) && body[field] !== null && typeof body[field] !== 'string') {
      issues.push({ field, message: 'Must be a string or null' })
    }
  }

  return {
    value: issues.length
      ? undefined
      : Object.fromEntries([...allowedFields]
        .filter((key) => Object.hasOwn(body, key))
        .map((key) => [key, body[key]])),
    issues,
  }
}

function validateUpdateDeviceBody(body) {
  const allowedFields = ['name', 'hostname', 'manufacturer', 'model', 'serialNumber']
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).some((key) => !allowedFields.includes(key))
    || Object.keys(body).length === 0
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Contains unsupported fields or no mutable fields' }],
    }
  }

  const issues = []
  if (Object.hasOwn(body, 'name') && (typeof body.name !== 'string' || !body.name.trim())) {
    issues.push({ field: 'name', message: 'Must be a non-empty string' })
  }
  for (const field of ['hostname', 'manufacturer', 'model', 'serialNumber']) {
    if (Object.hasOwn(body, field) && body[field] !== null && typeof body[field] !== 'string') {
      issues.push({ field, message: 'Must be a string or null' })
    }
  }
  return {
    value: issues.length
      ? undefined
      : Object.fromEntries(Object.keys(body).map((key) => [key, body[key]])),
    issues,
  }
}

function validateDeviceStatusBody(body) {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).length !== 1
    || !Object.hasOwn(body, 'status')
    || !DEVICE_STATUSES.has(body.status)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'status', message: 'Must be active, inactive, or maintenance' }],
    }
  }
  return { value: { status: body.status }, issues: [] }
}

function requireJson(request, _response, next) {
  if (!request.is('application/json')) {
    next(new AppError('Device requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

const deviceRoutes = Router()
const requireDeviceRead = createAuthorize('devices', 'read')
const requireDeviceCreate = createAuthorize('devices', 'create')
const requireDeviceUpdate = createAuthorize('devices', 'update')
const requireDeviceStatusChange = createAuthorize('devices', 'setStatus')

deviceRoutes.get(
  '/',
  requireSession,
  requireDeviceRead,
  validateRequest({ query: validateInventoryListQuery }),
  deviceController.listDevicesPage,
)
deviceRoutes.get(
  '/lookup',
  requireSession,
  requireDeviceRead,
  validateRequest({ query: validateInventoryLookupQuery }),
  deviceController.listDevices,
)
deviceRoutes.get(
  '/:deviceId',
  requireSession,
  requireDeviceRead,
  validateRequest({ params: validateDeviceIdParams }),
  deviceController.getDevice,
)
deviceRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireDeviceCreate,
  requireJson,
  validateRequest({ body: validateCreateDeviceBody }),
  deviceController.createDevice,
)
deviceRoutes.patch(
  '/:deviceId',
  requireSession,
  requireCsrf,
  requireDeviceUpdate,
  requireJson,
  validateRequest({
    params: validateDeviceIdParams,
    body: validateUpdateDeviceBody,
  }),
  deviceController.updateDevice,
)
deviceRoutes.patch(
  '/:deviceId/status',
  requireSession,
  requireCsrf,
  requireDeviceStatusChange,
  requireJson,
  validateRequest({
    params: validateDeviceIdParams,
    body: validateDeviceStatusBody,
  }),
  deviceController.changeDeviceStatus,
)

export default deviceRoutes
