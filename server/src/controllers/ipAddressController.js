import { ipAddressService } from '../services/ipAddressService.js'

export function createIpAddressController(service = ipAddressService) {
  async function listIpAddressesPage(request, response, next) {
    try {
      const result = await service.listIpAddressesPage(request.validated.query)
      response.status(200).json({
        ipAddresses: result.items,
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

  async function listIpAddresses(_request, response, next) {
    try {
      const ipAddresses = await service.listIpAddresses()
      response.status(200).json({ ipAddresses })
    } catch (error) {
      next(error)
    }
  }

  async function getIpAddress(request, response, next) {
    try {
      const ipAddress = await service.getIpAddress(
        request.validated.params.ipAddressId,
      )
      response.status(200).json({ ipAddress })
    } catch (error) {
      next(error)
    }
  }

  async function createIpAddress(request, response, next) {
    try {
      const ipAddress = await service.createIpAddress(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ ipAddress })
    } catch (error) {
      next(error)
    }
  }

  async function updateIpAddress(request, response, next) {
    try {
      const ipAddress = await service.updateIpAddress(
        request.validated.params.ipAddressId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ ipAddress })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({
    listIpAddresses, listIpAddressesPage,
    getIpAddress,
    createIpAddress,
    updateIpAddress,
  })
}

export const ipAddressController = createIpAddressController()
