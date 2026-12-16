import { Router } from 'express'
import { connectionController } from '../controllers/connectionController.js'
import { validateInventoryListQuery, validateInventoryLookupQuery } from '../validation/inventoryListQuery.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function validateConnectionIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'connectionId')
    || typeof params.connectionId !== 'string'
    || !UUID_PATTERN.test(params.connectionId)
  ) {
    return {
      value: undefined,
      issues: [{ field: 'connectionId', message: 'Must be a valid UUID' }],
    }
  }
  return { value: { connectionId: params.connectionId }, issues: [] }
}

function validateCreateBody(body) {
  const allowedFields = new Set(['interfaceAId', 'interfaceBId', 'description', 'verificationStatus'])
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
  for (const field of ['interfaceAId', 'interfaceBId']) {
    if (typeof body[field] !== 'string' || !UUID_PATTERN.test(body[field])) {
      issues.push({ field, message: 'Must be a valid Interface UUID' })
    }
  }
  if (
    Object.hasOwn(body, 'description')
    && body.description !== null
    && typeof body.description !== 'string'
  ) {
    issues.push({ field: 'description', message: 'Must be a string or null' })
  }
  if (
    Object.hasOwn(body, 'verificationStatus')
    && !['verified', 'unverified'].includes(body.verificationStatus)
  ) {
    issues.push({ field: 'verificationStatus', message: 'Must be verified or unverified' })
  }
  return {
    value: issues.length ? undefined : {
      interfaceAId: body.interfaceAId,
      interfaceBId: body.interfaceBId,
      ...(Object.hasOwn(body, 'description') ? { description: body.description } : {}),
      ...(Object.hasOwn(body, 'verificationStatus') ? { verificationStatus: body.verificationStatus } : {}),
    },
    issues,
  }
}

function validateUpdateBody(body) {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || Object.keys(body).some((key) => !['description', 'verificationStatus'].includes(key))
  ) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Contains unsupported fields' }],
    }
  }
  if (!Object.hasOwn(body, 'description') && !Object.hasOwn(body, 'verificationStatus')) {
    return {
      value: undefined,
      issues: [{ field: 'body', message: 'Must contain at least one updatable field' }],
    }
  }
  const issues = []
  if (
    Object.hasOwn(body, 'description')
    && body.description !== null
    && typeof body.description !== 'string'
  ) {
    issues.push({ field: 'description', message: 'Must be a string or null' })
  }
  if (
    Object.hasOwn(body, 'verificationStatus')
    && !['verified', 'unverified'].includes(body.verificationStatus)
  ) {
    issues.push({ field: 'verificationStatus', message: 'Must be verified or unverified' })
  }
  if (issues.length) return { value: undefined, issues }
  return {
    value: {
      ...(Object.hasOwn(body, 'description') ? { description: body.description } : {}),
      ...(Object.hasOwn(body, 'verificationStatus') ? { verificationStatus: body.verificationStatus } : {}),
    },
    issues: [],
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
    next(new AppError('Connection requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

const connectionRoutes = Router()
const requireConnectionRead = createAuthorize('connections', 'read')
const requireConnectionCreate = createAuthorize('connections', 'create')
const requireConnectionUpdate = createAuthorize('connections', 'update')

connectionRoutes.get(
  '/',
  requireSession,
  requireConnectionRead,
  validateRequest({ query: validateInventoryListQuery }),
  connectionController.listConnectionsPage,
)
connectionRoutes.get(
  '/lookup',
  requireSession,
  requireConnectionRead,
  validateRequest({ query: validateInventoryLookupQuery }),
  connectionController.listConnections,
)
connectionRoutes.get(
  '/:connectionId',
  requireSession,
  requireConnectionRead,
  validateRequest({ params: validateConnectionIdParams }),
  connectionController.getConnection,
)
connectionRoutes.post(
  '/',
  requireSession,
  requireCsrf,
  requireConnectionCreate,
  requireJson,
  validateRequest({ body: validateCreateBody }),
  connectionController.createConnection,
)
connectionRoutes.patch(
  '/:connectionId',
  requireSession,
  requireCsrf,
  requireConnectionUpdate,
  requireJson,
  validateRequest({
    params: validateConnectionIdParams,
    body: validateUpdateBody,
  }),
  connectionController.updateConnection,
)
connectionRoutes.post(
  '/:connectionId/end',
  requireSession,
  requireCsrf,
  requireConnectionUpdate,
  requireJson,
  validateRequest({
    params: validateConnectionIdParams,
    body: validateEmptyBody,
  }),
  connectionController.endConnection,
)

export default connectionRoutes
