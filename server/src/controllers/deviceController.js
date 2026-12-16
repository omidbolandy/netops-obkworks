import { deviceService } from '../services/deviceService.js'

export function createDeviceController(service = deviceService) {
  async function listDevicesPage(request, response, next) {
    try {
      const result = await service.listDevicesPage(request.validated.query)
      response.status(200).json({
        devices: result.items,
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

  async function listDevices(_request, response, next) {
    try {
      const devices = await service.listDevices()
      response.status(200).json({ devices })
    } catch (error) {
      next(error)
    }
  }

  async function getDevice(request, response, next) {
    try {
      const device = await service.getDevice(request.validated.params.deviceId)
      response.status(200).json({ device })
    } catch (error) {
      next(error)
    }
  }

  async function createDevice(request, response, next) {
    try {
      const device = await service.createDevice(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ device })
    } catch (error) {
      next(error)
    }
  }

  async function updateDevice(request, response, next) {
    try {
      const device = await service.updateDevice(
        request.validated.params.deviceId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ device })
    } catch (error) {
      next(error)
    }
  }

  async function changeDeviceStatus(request, response, next) {
    try {
      const device = await service.changeDeviceStatus(
        request.validated.params.deviceId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ device })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({
    listDevices, listDevicesPage,
    getDevice,
    createDevice,
    updateDevice,
    changeDeviceStatus,
  })
}

export const deviceController = createDeviceController()
