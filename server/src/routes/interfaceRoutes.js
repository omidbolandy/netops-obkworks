import { Router } from 'express'
import { interfaceController } from '../controllers/interfaceController.js'
import { validateInventoryListQuery, validateInventoryLookupQuery } from '../validation/inventoryListQuery.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'
import { isValidMacAddress } from '../utils/macAddress.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function validateInterfaceIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'interfaceId')
    || typeof params.interfaceId !== 'string'
    || !UUID_PATTERN.test(params.interfaceId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'interfaceId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { interfaceId: params.interfaceId }, issues: [] }
}

function validateCreateInterfaceBody(body) {
  const allowedFields = new Set([
    'deviceId',
    'name',
    'vlanMode',
    'macAddress',
    'description',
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
  if (typeof body.deviceId !== 'string' || !UUID_PATTERN.test(body.deviceId)) {
    issues.push({ field: 'deviceId', message: 'Must be a valid UUID' })
  }
  if (typeof body.name !== 'string' || !body.name.trim()) {
    issues.push({ field: 'name', message: 'Required' })
  }
  if (
    Object.hasOwn(body, 'vlanMode')
    && body.vlanMode !== null
    && !['access', 'trunk'].includes(body.vlanMode)
  ) {
    issues.push({ field: 'vlanMode', message: 'Must be access, trunk, or null' })
  }
  for (const field of ['macAddress', 'description']) {
    if (Object.hasOwn(body, field) && body[field] !== null && typeof body[field] !== 'string') {
      issues.push({ field, message: 'Must be a string or null' })
    }
  }
  if (
    Object.hasOwn(body, 'macAddress')
    && body.macAddress !== null
    && !isValidMacAddress(body.macAddress)
  ) {
    issues.push({ field: 'macAddress', message: 'Must be a valid PostgreSQL macaddr value' })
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

function validateUpdateInterfaceBody(body) {
  const allowedFields = [
    'name',
    'administrativeStatus',
    'vlanMode',
    'macAddress',
    'description',
  ]
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).length === 0
    || Object.keys(body).some((key) => !allowedFields.includes(key))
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
  if (
    Object.hasOwn(body, 'administrativeStatus')
    && !['enabled', 'disabled'].includes(body.administrativeStatus)
  ) {
    issues.push({ field: 'administrativeStatus', message: 'Must be enabled or disabled' })
  }
  if (
    Object.hasOwn(body, 'vlanMode')
    && body.vlanMode !== null
    && !['access', 'trunk'].includes(body.vlanMode)
  ) {
    issues.push({ field: 'vlanMode', message: 'Must be access, trunk, or null' })
  }
  for (const field of ['macAddress', 'description']) {
    if (Object.hasOwn(body, field) && body[field] !== null && typeof body[field] !== 'string') {
      issues.push({ field, message: 'Must be a string or null' })
    }
  }
  if (
    Object.hasOwn(body, 'macAddress')
    && body.macAddress !== null
    && !isValidMacAddress(body.macAddress)
  ) {
    issues.push({ field: 'macAddress', message: 'Must be a valid PostgreSQL macaddr value' })
  }

  return {
    value: issues.length
      ? undefined
      : Object.fromEntries(Object.keys(body).map((key) => [key, body[key]])),
    issues,
  }
}

function requireJson(request, _response, next) {
  if (!request.is('application/json')) {
    next(new AppError('Interface requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

const interfaceRoutes = Router()
const requireInterfaceRead = createAuthorize('interfaces', 'read')
const requireInterfaceCreate = createAuthorize('interfaces', 'create')
const requireInterfaceUpdate = createAuthorize('interfaces', 'update')

interfaceRoutes.get(
  '/',
  requireSession,
  requireInterfaceRead,
  validateRequest({ query: validateInventoryListQuery }),
  interfaceController.listInterfacesPage,
)
interfaceRoutes.get(
  '/lookup',
  requireSession,
  requireInterfaceRead,
  validateRequest({ query: validateInventoryLookupQuery }),
  interfaceController.listInterfaces,
)
interfaceRoutes.get(
  '/:interfaceId',
  requireSession,
  requireInterfaceRead,
  validateRequest({ params: validateInterfaceIdParams }),
  interfaceController.getInterface,
)
interfaceRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireInterfaceCreate,
  requireJson,
  validateRequest({ body: validateCreateInterfaceBody }),
  interfaceController.createInterface,
)
interfaceRoutes.patch(
  '/:interfaceId',
  requireSession,
  requireCsrf,
  requireInterfaceUpdate,
  requireJson,
  validateRequest({
    params: validateInterfaceIdParams,
    body: validateUpdateInterfaceBody,
  }),
  interfaceController.updateInterface,
)

export default interfaceRoutes
