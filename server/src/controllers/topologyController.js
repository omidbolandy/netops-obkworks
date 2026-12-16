import { topologyService } from '../services/topologyService.js'

export function createTopologyController(service = topologyService) {
  async function getTopology(request, response, next) {
    try {
      const topology = await service.getTopology(request.validated.query)
      response.status(200).json(topology)
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({ getTopology })
}

export const topologyController = createTopologyController()
