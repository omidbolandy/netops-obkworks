import { Router } from 'express'
import { networkPrefixController } from '../controllers/networkPrefixController.js'
import { validateInventoryListQuery, validateInventoryLookupQuery } from '../validation/inventoryListQuery.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function validatePrefixIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'prefixId')
    || typeof params.prefixId !== 'string'
    || !UUID_PATTERN.test(params.prefixId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'prefixId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { prefixId: params.prefixId }, issues: [] }
}

function validateCreateBody(body) {
  const allowedFields = new Set(['siteId', 'prefix', 'parentPrefixId', 'description'])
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
  if (typeof body.prefix !== 'string' || !body.prefix.trim()) {
    issues.push({ field: 'prefix', message: 'Required' })
  }
  if (
    Object.hasOwn(body, 'parentPrefixId')
    && body.parentPrefixId !== null
    && (typeof body.parentPrefixId !== 'string' || !UUID_PATTERN.test(body.parentPrefixId))
  ) {
    issues.push({ field: 'parentPrefixId', message: 'Must be a valid UUID or null' })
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
      siteId: body.siteId,
      prefix: body.prefix,
      parentPrefixId: Object.hasOwn(body, 'parentPrefixId') ? body.parentPrefixId : undefined,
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

function validateReplaceBody(body) {
  const allowedFields = new Set(['prefix', 'parentPrefixId', 'description'])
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
  if (typeof body.prefix !== 'string' || !body.prefix.trim()) {
    issues.push({ field: 'prefix', message: 'Required' })
  }
  if (
    Object.hasOwn(body, 'parentPrefixId')
    && body.parentPrefixId !== null
    && (typeof body.parentPrefixId !== 'string' || !UUID_PATTERN.test(body.parentPrefixId))
  ) {
    issues.push({ field: 'parentPrefixId', message: 'Must be a valid UUID or null' })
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
      prefix: body.prefix,
      parentPrefixId: Object.hasOwn(body, 'parentPrefixId') ? body.parentPrefixId : undefined,
      description: Object.hasOwn(body, 'description') ? body.description : undefined,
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
    next(new AppError('Prefix requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

const networkPrefixRoutes = Router()
const requireNetworkPrefixRead = createAuthorize('networkPrefixes', 'read')
const requireNetworkPrefixCreate = createAuthorize('networkPrefixes', 'create')
const requireNetworkPrefixUpdate = createAuthorize('networkPrefixes', 'update')

networkPrefixRoutes.get(
  '/',
  requireSession,
  requireNetworkPrefixRead,
  validateRequest({ query: validateInventoryListQuery }),
  networkPrefixController.listNetworkPrefixesPage,
)
networkPrefixRoutes.get(
  '/lookup',
  requireSession,
  requireNetworkPrefixRead,
  validateRequest({ query: validateInventoryLookupQuery }),
  networkPrefixController.listNetworkPrefixes,
)
networkPrefixRoutes.get(
  '/:prefixId',
  requireSession,
  requireNetworkPrefixRead,
  validateRequest({ params: validatePrefixIdParams }),
  networkPrefixController.getNetworkPrefix,
)
networkPrefixRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireNetworkPrefixCreate,
  requireJson,
  validateRequest({ body: validateCreateBody }),
  networkPrefixController.createNetworkPrefix,
)
networkPrefixRoutes.patch(
  '/:prefixId',
  requireSession,
  requireCsrf,
  requireNetworkPrefixUpdate,
  requireJson,
  validateRequest({
    params: validatePrefixIdParams,
    body: validateUpdateBody,
  }),
  networkPrefixController.updateNetworkPrefix,
)
networkPrefixRoutes.post(
  '/:prefixId/replace',
  requireSession,
  requireCsrf,
  requireNetworkPrefixUpdate,
  requireJson,
  validateRequest({
    params: validatePrefixIdParams,
    body: validateReplaceBody,
  }),
  networkPrefixController.replaceNetworkPrefix,
)
networkPrefixRoutes.post(
  '/:prefixId/retire',
  requireSession,
  requireCsrf,
  requireNetworkPrefixUpdate,
  requireJson,
  validateRequest({
    params: validatePrefixIdParams,
    body: validateEmptyBody,
  }),
  networkPrefixController.retireNetworkPrefix,
)

export default networkPrefixRoutes
