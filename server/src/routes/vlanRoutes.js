import { Router } from 'express'
import { vlanController } from '../controllers/vlanController.js'
import { validateInventoryListQuery, validateInventoryLookupQuery } from '../validation/inventoryListQuery.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function validateVlanIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'vlanId')
    || typeof params.vlanId !== 'string'
    || !UUID_PATTERN.test(params.vlanId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'vlanId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { vlanId: params.vlanId }, issues: [] }
}

function validateCreateVlanBody(body) {
  const allowedFields = new Set(['siteId', 'vlanNumber', 'name', 'description'])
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
  if (!Number.isInteger(body.vlanNumber) || body.vlanNumber < 1 || body.vlanNumber > 4094) {
    issues.push({ field: 'vlanNumber', message: 'Must be an integer from 1 through 4094' })
  }
  if (typeof body.name !== 'string' || !body.name.trim()) {
    issues.push({ field: 'name', message: 'Required' })
  }
  if (
    Object.hasOwn(body, 'description')
    && body.description !== null
    && typeof body.description !== 'string'
  ) {
    issues.push({ field: 'description', message: 'Must be a string or null' })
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

function validateUpdateVlanBody(body) {
  const allowedFields = ['name', 'description']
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
    Object.hasOwn(body, 'description')
    && body.description !== null
    && typeof body.description !== 'string'
  ) {
    issues.push({ field: 'description', message: 'Must be a string or null' })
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
    next(new AppError('VLAN requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

const vlanRoutes = Router()
const requireVlanRead = createAuthorize('vlans', 'read')
const requireVlanCreate = createAuthorize('vlans', 'create')
const requireVlanUpdate = createAuthorize('vlans', 'update')

vlanRoutes.get(
  '/',
  requireSession,
  requireVlanRead,
  validateRequest({ query: validateInventoryListQuery }),
  vlanController.listVlansPage,
)
vlanRoutes.get(
  '/lookup',
  requireSession,
  requireVlanRead,
  validateRequest({ query: validateInventoryLookupQuery }),
  vlanController.listVlans,
)
vlanRoutes.get(
  '/:vlanId',
  requireSession,
  requireVlanRead,
  validateRequest({ params: validateVlanIdParams }),
  vlanController.getVlan,
)
vlanRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireVlanCreate,
  requireJson,
  validateRequest({ body: validateCreateVlanBody }),
  vlanController.createVlan,
)
vlanRoutes.patch(
  '/:vlanId',
  requireSession,
  requireCsrf,
  requireVlanUpdate,
  requireJson,
  validateRequest({
    params: validateVlanIdParams,
    body: validateUpdateVlanBody,
  }),
  vlanController.updateVlan,
)

export default vlanRoutes
