import { rackPlacementService } from '../services/rackPlacementService.js'

export function createRackPlacementController(service = rackPlacementService) {
  async function listRackPlacementsPage(request, response, next) {
    try {
      const result = await service.listRackPlacementsPage(request.validated.query)
      response.status(200).json({
        rackPlacements: result.items,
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

  async function listRackPlacements(_request, response, next) {
    try {
      const rackPlacements = await service.listRackPlacements()
      response.status(200).json({ rackPlacements })
    } catch (error) {
      next(error)
    }
  }

  async function getRackPlacement(request, response, next) {
    try {
      const rackPlacement = await service.getRackPlacement(
        request.validated.params.rackPlacementId,
      )
      response.status(200).json({ rackPlacement })
    } catch (error) {
      next(error)
    }
  }

  async function createRackPlacement(request, response, next) {
    try {
      const rackPlacement = await service.createRackPlacement(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ rackPlacement })
    } catch (error) {
      next(error)
    }
  }

  async function endRackPlacement(request, response, next) {
    try {
      const rackPlacement = await service.endRackPlacement(
        request.validated.params.rackPlacementId,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ rackPlacement })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({
    listRackPlacements, listRackPlacementsPage,
    getRackPlacement,
    createRackPlacement,
    endRackPlacement,
  })
}

export const rackPlacementController = createRackPlacementController()
