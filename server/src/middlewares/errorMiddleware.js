import { AppError } from '../utils/AppError.js'
import { config } from '../config/env.js'
import { isSupportedLoginContentType } from '../utils/loginContentType.js'
import { hasMatchedLoginPostRoute } from '../utils/loginRouteMatch.js'
import { logError } from '../utils/logger.js'

function normalizeError(error, request) {
  if (error instanceof AppError) return error

  if (
    hasMatchedLoginPostRoute(request)
    && (
      error?.type === 'charset.unsupported'
      || (
        error?.type === 'entity.parse.failed'
        && !isSupportedLoginContentType(request.headers?.['content-type'])
      )
    )
  ) {
    return new AppError('Login requests must use application/json', {
      statusCode: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    })
  }

  if (error?.type === 'entity.parse.failed') {
    return new AppError('Request body must contain valid JSON', {
      statusCode: 400,
      code: 'INVALID_JSON',
    })
  }

  if (error?.type === 'entity.too.large') {
    return new AppError('Request body is too large', {
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
    })
  }

  return new AppError('An unexpected error occurred')
}

export function errorMiddleware(error, request, response, next) {
  if (response.headersSent) {
    next(error)
    return
  }

  const normalizedError = normalizeError(error, request)
  const isUnexpected = !(error instanceof AppError)

  if (
    Number.isInteger(normalizedError.retryAfterSeconds)
    && normalizedError.retryAfterSeconds > 0
  ) {
    response.setHeader('Retry-After', String(normalizedError.retryAfterSeconds))
  }

  logError({
    statusCode: normalizedError.statusCode,
    method: request.method,
    path: request.path,
    code: normalizedError.code,
    ...(isUnexpected ? { errorType: error?.name || 'UnknownError' } : {}),
  })

  const errorBody = {
    code: normalizedError.code,
    message: normalizedError.message,
    ...(normalizedError.details !== undefined ? { details: normalizedError.details } : {}),
  }

  if (isUnexpected && config.nodeEnv !== 'production') {
    errorBody.debug = { errorType: error?.name || 'UnknownError' }
  }

  response.status(normalizedError.statusCode).json({
    status: 'error',
    error: errorBody,
  })
}
