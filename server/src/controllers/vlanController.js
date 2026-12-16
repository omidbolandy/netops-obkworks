import { vlanService } from '../services/vlanService.js'

export function createVlanController(service = vlanService) {
  async function listVlansPage(request, response, next) {
    try {
      const result = await service.listVlansPage(request.validated.query)
      response.status(200).json({
        vlans: result.items,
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

  async function listVlans(_request, response, next) {
    try {
      const vlans = await service.listVlans()
      response.status(200).json({ vlans })
    } catch (error) {
      next(error)
    }
  }

  async function getVlan(request, response, next) {
    try {
      const vlan = await service.getVlan(request.validated.params.vlanId)
      response.status(200).json({ vlan })
    } catch (error) {
      next(error)
    }
  }

  async function createVlan(request, response, next) {
    try {
      const vlan = await service.createVlan(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ vlan })
    } catch (error) {
      next(error)
    }
  }

  async function updateVlan(request, response, next) {
    try {
      const vlan = await service.updateVlan(
        request.validated.params.vlanId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ vlan })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({ listVlans, listVlansPage, getVlan, createVlan, updateVlan })
}

export const vlanController = createVlanController()
