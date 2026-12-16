import { interfaceIpAssignmentService } from '../services/interfaceIpAssignmentService.js'

export function createInterfaceIpAssignmentController(
  service = interfaceIpAssignmentService,
) {
  async function listInterfaceIpAssignmentsPage(request, response, next) {
    try {
      const result = await service.listInterfaceIpAssignmentsPage(request.validated.query)
      response.status(200).json({
        interfaceIpAssignments: result.items,
        pagination: {
          limit: request.validated.query.limit,
          offset: request.validated.query.offset,
          total: result.total,
          hasMore: request.validated.query.offset + result.items.length < result.total,
        },
      })
    } catch (error) {
      next(error)
    }
  }

  async function listInterfaceIpAssignments(_request, response, next) {
    try {
      const interfaceIpAssignments = await service.listInterfaceIpAssignments()
      response.status(200).json({ interfaceIpAssignments })
    } catch (error) {
      next(error)
    }
  }

  async function getInterfaceIpAssignment(request, response, next) {
    try {
      const interfaceIpAssignment = await service.getInterfaceIpAssignment(
        request.validated.params.assignmentId,
      )
      response.status(200).json({ interfaceIpAssignment })
    } catch (error) {
      next(error)
    }
  }

  async function createInterfaceIpAssignment(request, response, next) {
    try {
      const interfaceIpAssignment = await service.createInterfaceIpAssignment(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ interfaceIpAssignment })
    } catch (error) {
      next(error)
    }
  }

  async function releaseInterfaceIpAssignment(request, response, next) {
    try {
      const interfaceIpAssignment = await service.releaseInterfaceIpAssignment(
        request.validated.params.assignmentId,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ interfaceIpAssignment })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({
    listInterfaceIpAssignments, listInterfaceIpAssignmentsPage,
    getInterfaceIpAssignment,
    createInterfaceIpAssignment,
    releaseInterfaceIpAssignment,
  })
}

export const interfaceIpAssignmentController =
  createInterfaceIpAssignmentController()
