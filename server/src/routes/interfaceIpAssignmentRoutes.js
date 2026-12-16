import { Router } from 'express'
import { interfaceIpAssignmentController } from '../controllers/interfaceIpAssignmentController.js'
import { validateInventoryListQuery, validateInventoryLookupQuery } from '../validation/inventoryListQuery.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function validateAssignmentIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'assignmentId')
    || typeof params.assignmentId !== 'string'
    || !UUID_PATTERN.test(params.assignmentId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'assignmentId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { assignmentId: params.assignmentId }, issues: [] }
}

function validateCreateBody(body) {
  const allowedFields = new Set(['interfaceId', 'ipAddressId'])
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
  for (const field of ['interfaceId', 'ipAddressId']) {
    if (typeof body[field] !== 'string' || !UUID_PATTERN.test(body[field])) {
      issues.push({ field, message: 'Must be a valid UUID' })
    }
  }
  return {
    value: issues.length ? undefined : { interfaceId: body.interfaceId, ipAddressId: body.ipAddressId },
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
    next(new AppError('Assignment requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

const interfaceIpAssignmentRoutes = Router()
const requireAssignmentRead = createAuthorize('interfaceIpAssignments', 'read')
const requireAssignmentCreate = createAuthorize('interfaceIpAssignments', 'create')
const requireAssignmentUpdate = createAuthorize('interfaceIpAssignments', 'update')

interfaceIpAssignmentRoutes.get(
  '/',
  requireSession,
  requireAssignmentRead,
  validateRequest({ query: validateInventoryListQuery }),
  interfaceIpAssignmentController.listInterfaceIpAssignmentsPage,
)
interfaceIpAssignmentRoutes.get(
  '/lookup',
  requireSession,
  requireAssignmentRead,
  validateRequest({ query: validateInventoryLookupQuery }),
  interfaceIpAssignmentController.listInterfaceIpAssignments,
)
interfaceIpAssignmentRoutes.get(
  '/:assignmentId',
  requireSession,
  requireAssignmentRead,
  validateRequest({ params: validateAssignmentIdParams }),
  interfaceIpAssignmentController.getInterfaceIpAssignment,
)
interfaceIpAssignmentRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireAssignmentCreate,
  requireJson,
  validateRequest({ body: validateCreateBody }),
  interfaceIpAssignmentController.createInterfaceIpAssignment,
)
interfaceIpAssignmentRoutes.post(
  '/:assignmentId/release',
  requireSession,
  requireCsrf,
  requireAssignmentUpdate,
  requireJson,
  validateRequest({
    params: validateAssignmentIdParams,
    body: validateEmptyBody,
  }),
  interfaceIpAssignmentController.releaseInterfaceIpAssignment,
)

export default interfaceIpAssignmentRoutes
