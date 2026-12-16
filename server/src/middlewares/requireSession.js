import { AppError } from '../utils/AppError.js'
import { readSessionCookie, serializeClearedSessionCookie } from '../utils/authentication.js'

const AUTHENTICATION_REQUIRED = new AppError('Authentication is required', {
  statusCode: 401,
  code: 'AUTHENTICATION_REQUIRED',
})

const authenticatedRequests = new WeakSet()
const trustedContexts = new WeakSet()

export function hasAuthenticatedSession(request) {
  return authenticatedRequests.has(request)
}

export function isTrustedAuthContext(context) {
  return context !== null
    && typeof context === 'object'
    && trustedContexts.has(context)
}

function createTrustedAuthContext(userId, role, sessionId) {
  const context = Object.freeze({ userId, role, sessionId })
  trustedContexts.add(context)
  return context
}

export async function requireSession(request, response, next) {
  const token = readSessionCookie(request)
  if (!token) {
    next(AUTHENTICATION_REQUIRED)
    return
  }

  try {
    const { authService } = await import('../services/authService.js')
    const session = await authService.validateSession(token)
    if (!session) {
      response.setHeader('Set-Cookie', serializeClearedSessionCookie())
      next(AUTHENTICATION_REQUIRED)
      return
    }
    request.auth = createTrustedAuthContext(session.user_id, session.role_code, session.id)
    authenticatedRequests.add(request)
    next()
  } catch (error) {
    next(error)
  }
}
