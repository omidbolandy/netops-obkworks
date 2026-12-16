import { Router } from 'express'
import { dashboardReportController } from '../controllers/dashboardReportController.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { validateDashboardReportQuery } from '../utils/dashboardReportQuery.js'

const reportRoutes = Router()
const requireStandardReportsRead = createAuthorize('standardReports', 'read')

const reportHandlers = Object.freeze({
  '/sites': ['sites', dashboardReportController.getSites],
  '/devices': ['devices', dashboardReportController.getDevices],
  '/interfaces': ['interfaces', dashboardReportController.getInterfaces],
  '/vlans': ['vlans', dashboardReportController.getVlans],
  '/ipam/prefixes': ['prefixes', dashboardReportController.getPrefixes],
  '/ipam/addresses': ['addresses', dashboardReportController.getAddresses],
  '/racks': ['racks', dashboardReportController.getRacks],
  '/rack-placements': ['placements', dashboardReportController.getPlacements],
  '/connections': ['connections', dashboardReportController.getConnections],
})

for (const [path, [report, handler]] of Object.entries(reportHandlers)) {
  reportRoutes.get(
    path,
    requireSession,
    requireStandardReportsRead,
    validateRequest({
      query: (query) => validateDashboardReportQuery(report, query),
    }),
    handler,
  )
}

export default reportRoutes
