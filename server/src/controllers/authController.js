import { authService } from '../services/authService.js'
import {
  createCsrfToken,
  readSessionCookie,
  serializeClearedSessionCookie,
  serializeSessionCookie,
  SESSION_ABSOLUTE_LIFETIME_SECONDS,
} from '../utils/authentication.js'
import { AppError } from '../utils/AppError.js'

const SESSION_ROLE_NAMES = Object.freeze({
  admin: 'Admin',
  'network-engineer': 'Network Engineer',
  viewer: 'Viewer',
})

function preventCaching(response) {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Pragma', 'no-cache')
}

export function createAuthController(service = authService) {
  async function login(request, response, next) {
    try {
      const result = await service.login({
        ...request.validated.body,
        requestId: request.requestId,
      })
      preventCaching(response)
      response.setHeader(
        'Set-Cookie',
        serializeSessionCookie(
          result.token,
          new Date(Date.now() + SESSION_ABSOLUTE_LIFETIME_SECONDS * 1000),
        ),
      )
      response.status(204).end()
    } catch (error) {
      next(error)
    }
  }

  function getCsrfToken(request, response) {
    preventCaching(response)
    response.status(200).json({ csrfToken: createCsrfToken(readSessionCookie(request)) })
  }

  function getSession(request, response, next) {
    preventCaching(response)
    const roleCode = request.auth?.role
    if (!Object.hasOwn(SESSION_ROLE_NAMES, roleCode)) {
      next(new AppError('An unexpected error occurred'))
      return
    }

    response.status(200).json({
      userId: request.auth.userId,
      role: SESSION_ROLE_NAMES[roleCode],
    })
  }

  async function listSessions(request, response, next) {
    preventCaching(response)
    try {
      const sessions = await service.listSessions(request.auth)
      response.status(200).json({ sessions })
    } catch (error) {
      next(error)
    }
  }

  async function revokeOtherSession(request, response, next) {
    preventCaching(response)
    try {
      await service.revokeOtherSession(
        request.validated.params.sessionId,
        request.auth,
        request.requestId,
      )
      response.status(204).end()
    } catch (error) {
      next(error)
    }
  }

  async function revokeOtherSessions(request, response, next) {
    preventCaching(response)
    try {
      const revokedCount = await service.revokeOtherSessions(request.auth, request.requestId)
      response.status(200).json({ revokedCount })
    } catch (error) {
      next(error)
    }
  }

  async function logout(request, response, next) {
    try {
      const token = readSessionCookie(request)
      if (token) await service.logout(token, request.requestId)
      preventCaching(response)
      response.setHeader('Set-Cookie', serializeClearedSessionCookie())
      response.status(204).end()
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({
    login,
    getCsrfToken,
    getSession,
    listSessions,
    revokeOtherSession,
    revokeOtherSessions,
    logout,
  })
}

export const authController = createAuthController()
