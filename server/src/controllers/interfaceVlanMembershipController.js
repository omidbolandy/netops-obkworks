import { interfaceVlanMembershipService } from '../services/interfaceVlanMembershipService.js'

export function createInterfaceVlanMembershipController(
  service = interfaceVlanMembershipService,
) {
  async function listInterfaceVlanMembershipsPage(request, response, next) {
    try {
      const result = await service.listInterfaceVlanMembershipsPage(request.validated.query)
      response.status(200).json({
        interfaceVlanMemberships: result.items,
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

  async function listInterfaceVlanMemberships(_request, response, next) {
    try {
      const interfaceVlanMemberships = await service.listInterfaceVlanMemberships()
      response.status(200).json({ interfaceVlanMemberships })
    } catch (error) {
      next(error)
    }
  }

  async function getInterfaceVlanMembership(request, response, next) {
    try {
      const interfaceVlanMembership = await service.getInterfaceVlanMembership(
        request.validated.params.membershipId,
      )
      response.status(200).json({ interfaceVlanMembership })
    } catch (error) {
      next(error)
    }
  }

  async function createInterfaceVlanMembership(request, response, next) {
    try {
      const interfaceVlanMembership = await service.createInterfaceVlanMembership(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ interfaceVlanMembership })
    } catch (error) {
      next(error)
    }
  }

  async function updateInterfaceVlanMembership(request, response, next) {
    try {
      const interfaceVlanMembership = await service.updateInterfaceVlanMembership(
        request.validated.params.membershipId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ interfaceVlanMembership })
    } catch (error) {
      next(error)
    }
  }

  async function removeInterfaceVlanMembership(request, response, next) {
    try {
      await service.removeInterfaceVlanMembership(
        request.validated.params.membershipId,
        request.auth,
        request.requestId,
      )
      response.status(204).end()
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({
    listInterfaceVlanMemberships, listInterfaceVlanMembershipsPage,
    getInterfaceVlanMembership,
    createInterfaceVlanMembership,
    updateInterfaceVlanMembership,
    removeInterfaceVlanMembership,
  })
}

export const interfaceVlanMembershipController =
  createInterfaceVlanMembershipController()
