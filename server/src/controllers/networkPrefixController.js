import { networkPrefixService } from '../services/networkPrefixService.js'

export function createNetworkPrefixController(service = networkPrefixService) {
  async function listNetworkPrefixesPage(request, response, next) {
    try {
      const result = await service.listNetworkPrefixesPage(request.validated.query)
      response.status(200).json({
        networkPrefixes: result.items,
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

  async function listNetworkPrefixes(_request, response, next) {
    try {
      const networkPrefixes = await service.listNetworkPrefixes()
      response.status(200).json({ networkPrefixes })
    } catch (error) {
      next(error)
    }
  }

  async function getNetworkPrefix(request, response, next) {
    try {
      const networkPrefix = await service.getNetworkPrefix(
        request.validated.params.prefixId,
      )
      response.status(200).json({ networkPrefix })
    } catch (error) {
      next(error)
    }
  }

  async function createNetworkPrefix(request, response, next) {
    try {
      const networkPrefix = await service.createNetworkPrefix(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ networkPrefix })
    } catch (error) {
      next(error)
    }
  }

  async function updateNetworkPrefix(request, response, next) {
    try {
      const networkPrefix = await service.updateNetworkPrefix(
        request.validated.params.prefixId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ networkPrefix })
    } catch (error) {
      next(error)
    }
  }

  async function replaceNetworkPrefix(request, response, next) {
    try {
      const replacement = await service.replaceNetworkPrefix(
        request.validated.params.prefixId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ replacement })
    } catch (error) {
      next(error)
    }
  }

  async function retireNetworkPrefix(request, response, next) {
    try {
      const networkPrefix = await service.retireNetworkPrefix(
        request.validated.params.prefixId,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ networkPrefix })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({
    listNetworkPrefixes, listNetworkPrefixesPage,
    getNetworkPrefix,
    createNetworkPrefix,
    updateNetworkPrefix,
    replaceNetworkPrefix,
    retireNetworkPrefix,
  })
}

export const networkPrefixController = createNetworkPrefixController()
