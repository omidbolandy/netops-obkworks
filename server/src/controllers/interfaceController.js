import { interfaceService } from '../services/interfaceService.js'

export function createInterfaceController(service = interfaceService) {
  async function listInterfacesPage(request, response, next) {
    try {
      const result = await service.listInterfacesPage(request.validated.query)
      response.status(200).json({
        interfaces: result.items,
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

  async function listInterfaces(_request, response, next) {
    try {
      const interfaces = await service.listInterfaces()
      response.status(200).json({ interfaces })
    } catch (error) {
      next(error)
    }
  }

  async function getInterface(request, response, next) {
    try {
      const networkInterface = await service.getInterface(
        request.validated.params.interfaceId,
      )
      response.status(200).json({ interface: networkInterface })
    } catch (error) {
      next(error)
    }
  }

  async function createInterface(request, response, next) {
    try {
      const networkInterface = await service.createInterface(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ interface: networkInterface })
    } catch (error) {
      next(error)
    }
  }

  async function updateInterface(request, response, next) {
    try {
      const networkInterface = await service.updateInterface(
        request.validated.params.interfaceId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ interface: networkInterface })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({
    listInterfaces, listInterfacesPage,
    getInterface,
    createInterface,
    updateInterface,
  })
}

export const interfaceController = createInterfaceController()
