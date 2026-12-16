import { siteService } from '../services/siteService.js'

export function createSiteController(service = siteService) {
  async function listSitesPage(request, response, next) {
    try {
      const result = await service.listSitesPage(request.validated.query)
      response.status(200).json({
        sites: result.items,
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

  async function listSites(_request, response, next) {
    try {
      const sites = await service.listSites()
      response.status(200).json({ sites })
    } catch (error) {
      next(error)
    }
  }

  async function getSite(request, response, next) {
    try {
      const site = await service.getSite(request.validated.params.siteId)
      response.status(200).json({ site })
    } catch (error) {
      next(error)
    }
  }

  async function createSite(request, response, next) {
    try {
      const site = await service.createSite(
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(201).json({ site })
    } catch (error) {
      next(error)
    }
  }

  async function updateSite(request, response, next) {
    try {
      const site = await service.updateSite(
        request.validated.params.siteId,
        request.validated.body,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ site })
    } catch (error) {
      next(error)
    }
  }

  async function deactivateSite(request, response, next) {
    try {
      const site = await service.deactivateSite(
        request.validated.params.siteId,
        request.auth,
        request.requestId,
      )
      response.status(200).json({ site })
    } catch (error) {
      next(error)
    }
  }

  return Object.freeze({ listSites, listSitesPage, getSite, createSite, updateSite, deactivateSite })
}

export const siteController = createSiteController()
