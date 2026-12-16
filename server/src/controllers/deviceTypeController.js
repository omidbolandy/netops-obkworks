import { deviceTypeService } from '../services/deviceTypeService.js'

export function createDeviceTypeController(service = deviceTypeService) {
  async function listDeviceTypesPage(request, response, next) {
    try {
      const result = await service.listDeviceTypesPage(request.validated.query)
      response.status(200).json({
        deviceTypes: result.items,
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

  async function listDeviceTypes(_request, response, next) {
    try {
      const deviceTypes = await service.listDeviceTypes()
      response.status(200).json({ deviceTypes })
    } catch (error) {
      next(error)
    }
  }

  async function getDeviceType(request, response, next) {
    try {
      const deviceType = await service.getDeviceType(
        request.validated.params.deviceTypeId,
      )
      response.status(200).json({ deviceType })
    } catch (error) {
      next(error)
    }
  }

  async function createDeviceType(request, response, next) {
    try {
      const deviceType = await service.createDeviceType(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ deviceType })
    } catch (error) {
      next(error)
    }
  }

  async function updateDeviceType(request, response, next) {
    try {
      const deviceType = await service.updateDeviceType(
        request.validated.params.deviceTypeId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ deviceType })
    } catch (error) {
      next(error)
    }
  }

  async function deactivateDeviceType(request, response, next) {
    try {
      const deviceType = await service.deactivateDeviceType(
        request.validated.params.deviceTypeId,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ deviceType })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({
    listDeviceTypes, listDeviceTypesPage,
    getDeviceType,
    createDeviceType,
    updateDeviceType,
    deactivateDeviceType,
  })
}

export const deviceTypeController = createDeviceTypeController()
