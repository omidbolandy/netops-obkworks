import { config } from '../config/env.js'
import { AppError } from '../utils/AppError.js'
import {
  createCsrfToken,
  csrfTokensMatch,
  readSessionCookie,
} from '../utils/authentication.js'

function isAllowedOrigin(request, publicOrigin) {
  return typeof publicOrigin === 'string'
    && request.get('origin') === publicOrigin
}

export function createRequireSameOrigin({ publicOrigin = config.publicOrigin } = {}) {
  return function requireSameOrigin(request, _response, next) {
    if (!publicOrigin) {
      next(new AppError('Authentication origin is not configured', {
        statusCode: 503,
        code: 'AUTH_ORIGIN_UNAVAILABLE',
      }))
      return
    }

    if (!isAllowedOrigin(request, publicOrigin)) {
      next(new AppError('Request origin is not allowed', {
        statusCode: 403,
        code: 'INVALID_ORIGIN',
      }))
      return
    }

    next()
  }
}

export function createRequireCsrf({ publicOrigin = config.publicOrigin } = {}) {
  const requireSameOrigin = createRequireSameOrigin({ publicOrigin })

  return function requireCsrf(request, response, next) {
    requireSameOrigin(request, response, (originError) => {
      if (originError) {
        next(originError)
        return
      }

      const token = readSessionCookie(request)
      const expected = token && createCsrfToken(token)
      const supplied = request.get('x-csrf-token')
      if (!expected || !csrfTokensMatch(expected, supplied)) {
        next(new AppError('A valid CSRF proof is required', {
          statusCode: 403,
          code: 'CSRF_INVALID',
        }))
        return
      }

      next()
    })
  }
}

export function createRequireLogoutCsrf({ publicOrigin = config.publicOrigin } = {}) {
  const requireCsrf = createRequireCsrf({ publicOrigin })

  return function requireLogoutCsrf(request, response, next) {
    if (!readSessionCookie(request)) {
      next()
      return
    }

    requireCsrf(request, response, next)
  }
}

export const requireSameOrigin = createRequireSameOrigin()
export const requireCsrf = createRequireCsrf()
export const requireLogoutCsrf = createRequireLogoutCsrf()
