import { Router } from 'express'
import { authController } from '../controllers/authController.js'
import { requireCsrf, requireLogoutCsrf } from '../middlewares/requireCsrf.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { AppError } from '../utils/AppError.js'
import { isSupportedLoginContentType } from '../utils/loginContentType.js'

function validateLoginBody(body) {
  const issues = []
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { value: undefined, issues: [{ field: 'body', message: 'Must be an object' }] }
  }
  if (typeof body.email !== 'string') {
    issues.push({ field: 'email', message: 'Must be a string' })
  }
  if (typeof body.password !== 'string') {
    issues.push({ field: 'password', message: 'Must be a string' })
  }
  if (Object.keys(body).some((key) => key !== 'email' && key !== 'password')) {
    issues.push({ field: 'body', message: 'Contains unsupported fields' })
  }
  return {
    value: issues.length ? undefined : { email: body.email, password: body.password },
    issues,
  }
}

const authRoutes = Router()
const validateLogin = validateRequest({ body: validateLoginBody })
const SESSION_ID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function requireJson(request, _response, next) {
  if (!request.is('application/json')) {
    next(new AppError('Session management requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

function requireEmptyJsonObject(request, _response, next) {
  if (
    !request.body
    || typeof request.body !== 'object'
    || Array.isArray(request.body)
    || Object.keys(request.body).length > 0
  ) {
    next(new AppError('Session management requests must use an empty JSON object', {
      statusCode: 422,
      code: 'VALIDATION_ERROR',
    }))
    return
  }
  next()
}

function validateEmptyQuery(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query) || Object.keys(query).length) {
    return { issues: [{ field: 'query', message: 'Must not contain query parameters' }] }
  }
  return { value: {}, issues: [] }
}

function validateSessionIdParams(params) {
  if (
    !params
    || typeof params !== 'object'
    || Array.isArray(params)
    || Object.keys(params).some((key) => key !== 'sessionId')
    || typeof params.sessionId !== 'string'
    || !SESSION_ID_PATTERN.test(params.sessionId)
  ) {
    return {
      issues: [{ field: 'sessionId', message: 'Must be a valid Session ID' }],
    }
  }
  return { value: { sessionId: params.sessionId }, issues: [] }
}

function requireLoginJson(request, _response, next) {
  const contentType = request.get('content-type')
  if (!isSupportedLoginContentType(contentType)) {
    next(new AppError('Login requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    }))
    return
  }
  next()
}

authRoutes.post('/login', requireLoginJson, validateLogin, authController.login)
authRoutes.get('/csrf', requireSession, authController.getCsrfToken)
authRoutes.get('/session', requireSession, authController.getSession)
authRoutes.get('/sessions', requireSession, authController.listSessions)
authRoutes.post(
  '/sessions/revoke-others',
  requireSession,
  requireCsrf,
  requireJson,
  requireEmptyJsonObject,
  validateRequest({ query: validateEmptyQuery }),
  authController.revokeOtherSessions,
)
authRoutes.post(
  '/sessions/:sessionId/revoke',
  requireSession,
  requireCsrf,
  requireJson,
  requireEmptyJsonObject,
  validateRequest({
    params: validateSessionIdParams,
    query: validateEmptyQuery,
  }),
  authController.revokeOtherSession,
)
authRoutes.post('/logout', requireLogoutCsrf, authController.logout)

export default authRoutes
