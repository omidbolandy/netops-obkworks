import { Router } from 'express'
import { interfaceVlanMembershipController } from '../controllers/interfaceVlanMembershipController.js'
import { validateInventoryListQuery, validateInventoryLookupQuery } from '../validation/inventoryListQuery.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function validateMembershipIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'membershipId')
    || typeof params.membershipId !== 'string'
    || !UUID_PATTERN.test(params.membershipId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'membershipId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { membershipId: params.membershipId }, issues: [] }
}

function validateCreateBody(body) {
  const allowedFields = new Set(['interfaceId', 'vlanId', 'membershipMode'])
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
  for (const field of ['interfaceId', 'vlanId']) {
    if (typeof body[field] !== 'string' || !UUID_PATTERN.test(body[field])) {
      issues.push({ field, message: 'Must be a valid UUID' })
    }
  }
  if (!['access', 'tagged', 'native'].includes(body.membershipMode)) {
    issues.push({ field: 'membershipMode', message: 'Must be access, tagged, or native' })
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

function validateUpdateBody(body) {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).length !== 1
    || Object.keys(body).some((key) => key !== 'membershipMode')
    || !['access', 'tagged', 'native'].includes(body.membershipMode)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Must contain only a valid membershipMode' }],
    }
  }
  return { value: { membershipMode: body.membershipMode }, issues: [] }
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
    next(new AppError('Membership requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

const interfaceVlanMembershipRoutes = Router()
const requireMembershipRead = createAuthorize('interfaceVlanMemberships', 'read')
const requireMembershipCreate = createAuthorize('interfaceVlanMemberships', 'create')
const requireMembershipUpdate = createAuthorize('interfaceVlanMemberships', 'update')
const requireMembershipRemove = createAuthorize('interfaceVlanMemberships', 'remove')

interfaceVlanMembershipRoutes.get(
  '/',
  requireSession,
  requireMembershipRead,
  validateRequest({ query: validateInventoryListQuery }),
  interfaceVlanMembershipController.listInterfaceVlanMembershipsPage,
)
interfaceVlanMembershipRoutes.get(
  '/lookup',
  requireSession,
  requireMembershipRead,
  validateRequest({ query: validateInventoryLookupQuery }),
  interfaceVlanMembershipController.listInterfaceVlanMemberships,
)
interfaceVlanMembershipRoutes.get(
  '/:membershipId',
  requireSession,
  requireMembershipRead,
  validateRequest({ params: validateMembershipIdParams }),
  interfaceVlanMembershipController.getInterfaceVlanMembership,
)
interfaceVlanMembershipRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireMembershipCreate,
  requireJson,
  validateRequest({ body: validateCreateBody }),
  interfaceVlanMembershipController.createInterfaceVlanMembership,
)
interfaceVlanMembershipRoutes.patch(
  '/:membershipId',
  requireSession,
  requireCsrf,
  requireMembershipUpdate,
  requireJson,
  validateRequest({
    params: validateMembershipIdParams,
    body: validateUpdateBody,
  }),
  interfaceVlanMembershipController.updateInterfaceVlanMembership,
)
interfaceVlanMembershipRoutes.delete(
  '/:membershipId',
  requireSession,
  requireCsrf,
  requireMembershipRemove,
  validateRequest({
    params: validateMembershipIdParams,
    body: validateEmptyBody,
  }),
  interfaceVlanMembershipController.removeInterfaceVlanMembership,
)

export default interfaceVlanMembershipRoutes
