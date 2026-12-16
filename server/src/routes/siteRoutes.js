import { Router } from 'express'
import { siteController } from '../controllers/siteController.js'
import { validateUnscopedInventoryListQuery, validateInventoryLookupQuery } from '../validation/inventoryListQuery.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function validateSiteIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'siteId')
    || typeof params.siteId !== 'string'
    || !UUID_PATTERN.test(params.siteId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'siteId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { siteId: params.siteId }, issues: [] }
}

function validateCreateSiteBody(body) {
  const allowed = new Set(['code', 'displayName', 'address', 'timezone', 'siteType'])
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).some((key) => !allowed.has(key))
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
  for (const field of ['address', 'timezone', 'siteType']) {
    if (Object.hasOwn(body, field) && body[field] !== null && typeof body[field] !== 'string') {
      issues.push({ field, message: 'Must be a string or null' })
    }
  }

  return {
    value: issues.length
      ? undefined
      : Object.fromEntries([...allowed].filter((key) => Object.hasOwn(body, key))
        .map((key) => [key, body[key]])),
    issues,
  }
}

function validateUpdateSiteBody(body) {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).some((key) => key !== 'displayName')
    || typeof body.displayName !== 'string'
    || !body.displayName.trim()
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Must contain only a non-empty displayName' }],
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
    next(new AppError('Site requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

const siteRoutes = Router()
const requireSiteRead = createAuthorize('sites', 'read')
const requireSiteCreate = createAuthorize('sites', 'create')
const requireSiteUpdate = createAuthorize('sites', 'update')
const requireSiteDeactivate = createAuthorize('sites', 'deactivate')

siteRoutes.get(
  '/',
  requireSession,
  requireSiteRead,
  validateRequest({ query: validateUnscopedInventoryListQuery }),
  siteController.listSitesPage,
)
siteRoutes.get(
  '/lookup',
  requireSession,
  requireSiteRead,
  validateRequest({ query: validateInventoryLookupQuery }),
  siteController.listSites,
)
siteRoutes.get(
  '/:siteId',
  requireSession,
  requireSiteRead,
  validateRequest({ params: validateSiteIdParams }),
  siteController.getSite,
)
siteRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireSiteCreate,
  requireJson,
  validateRequest({ body: validateCreateSiteBody }),
  siteController.createSite,
)
siteRoutes.patch(
  '/:siteId',
  requireSession,
  requireCsrf,
  requireSiteUpdate,
  requireJson,
  validateRequest({
    params: validateSiteIdParams,
    body: validateUpdateSiteBody,
  }),
  siteController.updateSite,
)
siteRoutes.post(
  '/:siteId/deactivate',
  requireSession,
  requireCsrf,
  requireSiteDeactivate,
  requireJson,
  validateRequest({
    params: validateSiteIdParams,
    body: validateEmptyBody,
  }),
  siteController.deactivateSite,
)

export default siteRoutes
