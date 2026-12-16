import { Router } from 'express'
import { ipAddressController } from '../controllers/ipAddressController.js'
import { validateInventoryListQuery, validateInventoryLookupQuery } from '../validation/inventoryListQuery.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function validateIpAddressIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'ipAddressId')
    || typeof params.ipAddressId !== 'string'
    || !UUID_PATTERN.test(params.ipAddressId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'ipAddressId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { ipAddressId: params.ipAddressId }, issues: [] }
}

function validateCreateBody(body) {
  const allowedFields = new Set(['prefixId', 'address', 'description'])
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
  if (typeof body.prefixId !== 'string' || !UUID_PATTERN.test(body.prefixId)) {
    issues.push({ field: 'prefixId', message: 'Must be a valid UUID' })
  }
  if (typeof body.address !== 'string' || !body.address.trim()) {
    issues.push({ field: 'address', message: 'Required' })
  }
  if (
    Object.hasOwn(body, 'description')
    && body.description !== null
    && typeof body.description !== 'string'
  ) {
    issues.push({ field: 'description', message: 'Must be a string or null' })
  }
  return {
    value: issues.length ? undefined : {
      prefixId: body.prefixId,
      address: body.address,
      description: Object.hasOwn(body, 'description') ? body.description : undefined,
    },
    issues,
  }
}

function validateUpdateBody(body) {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).some((key) => key !== 'description')
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Contains unsupported or immutable fields' }],
    }
  }
  if (body.description !== null && typeof body.description !== 'string') {
    return {
      value: undefined,
      issues: [{ field: 'description', message: 'Must be a string or null' }],
    }
  }
  return { value: { description: body.description }, issues: [] }
}

function requireJson(request, _response, next) {
  if (!request.is('application/json')) {
    next(new AppError('IP address requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

const ipAddressRoutes = Router()
const requireIpAddressRead = createAuthorize('ipAddresses', 'read')
const requireIpAddressCreate = createAuthorize('ipAddresses', 'create')
const requireIpAddressUpdate = createAuthorize('ipAddresses', 'update')

ipAddressRoutes.get(
  '/',
  requireSession,
  requireIpAddressRead,
  validateRequest({ query: validateInventoryListQuery }),
  ipAddressController.listIpAddressesPage,
)
ipAddressRoutes.get(
  '/lookup',
  requireSession,
  requireIpAddressRead,
  validateRequest({ query: validateInventoryLookupQuery }),
  ipAddressController.listIpAddresses,
)
ipAddressRoutes.get(
  '/:ipAddressId',
  requireSession,
  requireIpAddressRead,
  validateRequest({ params: validateIpAddressIdParams }),
  ipAddressController.getIpAddress,
)
ipAddressRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireIpAddressCreate,
  requireJson,
  validateRequest({ body: validateCreateBody }),
  ipAddressController.createIpAddress,
)
ipAddressRoutes.patch(
  '/:ipAddressId',
  requireSession,
  requireCsrf,
  requireIpAddressUpdate,
  requireJson,
  validateRequest({
    params: validateIpAddressIdParams,
    body: validateUpdateBody,
  }),
  ipAddressController.updateIpAddress,
)

export default ipAddressRoutes
