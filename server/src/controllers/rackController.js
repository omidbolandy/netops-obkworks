import { rackService } from '../services/rackService.js'

export function createRackController(service = rackService) {
  async function listRacksPage(request, response, next) {
    try {
      const result = await service.listRacksPage(request.validated.query)
      response.status(200).json({
        racks: result.items,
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

  async function listRacks(_request, response, next) {
    try {
      const racks = await service.listRacks()
      response.status(200).json({ racks })
    } catch (error) {
      next(error)
    }
  }

  async function getRack(request, response, next) {
    try {
      const rack = await service.getRack(request.validated.params.rackId)
      response.status(200).json({ rack })
    } catch (error) {
      next(error)
    }
  }

  async function createRack(request, response, next) {
    try {
      const rack = await service.createRack(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ rack })
    } catch (error) {
      next(error)
    }
  }

  async function updateRack(request, response, next) {
    try {
      const rack = await service.updateRack(
        request.validated.params.rackId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ rack })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({ listRacks, listRacksPage, getRack, createRack, updateRack })
}

export const rackController = createRackController()
