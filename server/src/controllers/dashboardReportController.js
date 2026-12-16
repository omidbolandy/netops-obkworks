import { dashboardReportService } from '../services/dashboardReportService.js'

export function createDashboardReportController(service = dashboardReportService) {
  async function getDashboardSummary(request, response, next) {
    try {
      const data = await service.getDashboardSummary(request.validated.query)
      response.status(200).json({ status: 'ok', data: { dashboard: data } })
    } catch (error) {
      next(error)
    }
  }

  function reportHandler(report) {
    return async function getReport(request, response, next) {
      try {
        const data = await service.getReport(report, request.validated.query)
        response.status(200).json({ status: 'ok', data })
      } catch (error) {
        next(error)
      }
    }
  }

  return Object.freeze({
    getDashboardSummary,
    getSites: reportHandler('sites'),
    getDevices: reportHandler('devices'),
    getInterfaces: reportHandler('interfaces'),
    getVlans: reportHandler('vlans'),
    getPrefixes: reportHandler('prefixes'),
    getAddresses: reportHandler('addresses'),
    getRacks: reportHandler('racks'),
    getPlacements: reportHandler('placements'),
    getConnections: reportHandler('connections'),
  })
}

export const dashboardReportController = createDashboardReportController()
