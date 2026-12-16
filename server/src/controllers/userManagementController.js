import { userManagementService } from '../services/userManagementService.js'

function preventCaching(response) {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Pragma', 'no-cache')
}

export function createUserManagementController(service = userManagementService) {
  async function listUsers(request, response, next) {
    preventCaching(response)
    try {
      const result = await service.listUsers(request.validated.query)
      response.status(200).json(result)
    } catch (error) {
      next(error)
    }
  }

  async function getUser(request, response, next) {
    preventCaching(response)
    try {
      const user = await service.getUser(request.validated.params.userId)
      response.status(200).json({ user })
    } catch (error) {
      next(error)
    }
  }

  async function createUser(request, response, next) {
    preventCaching(response)
    try {
      const user = await service.createUser(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ user })
    } catch (error) {
      next(error)
    }
  }

  async function updateUserProfile(request, response, next) {
    preventCaching(response)
    try {
      const user = await service.updateUserProfile(
        request.validated.params.userId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ user })
    } catch (error) {
      next(error)
    }
  }

  async function changeUserRole(request, response, next) {
    preventCaching(response)
    try {
      const user = await service.changeUserRole(
        request.validated.params.userId,
        request.validated.body.roleCode,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ user })
    } catch (error) {
      next(error)
    }
  }

  async function resetUserPassword(request, response, next) {
    preventCaching(response)
    try {
      await service.resetUserPassword(
        request.validated.params.userId,
        request.validated.body.newPassword,
        request.auth,
        request.requestId,
      )
      response.status(204).end()
    } catch (error) {
      next(error)
    }
  }

  async function revokeUserSessions(request, response, next) {
    preventCaching(response)
    try {
      const revokedCount = await service.revokeUserSessions(
        request.validated.params.userId,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ revokedCount })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({
    listUsers,
    getUser,
    createUser,
    updateUserProfile,
    changeUserRole,
    revokeUserSessions,
    resetUserPassword,
  })
}

export const userManagementController = createUserManagementController()
