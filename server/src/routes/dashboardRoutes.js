import { Router } from 'express'
import { dashboardReportController } from '../controllers/dashboardReportController.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { validateDashboardReportQuery } from '../utils/dashboardReportQuery.js'

const dashboardRoutes = Router()
const requireDashboardRead = createAuthorize('dashboard', 'read')

dashboardRoutes.get(
  '/summary',
  requireSession,
  requireDashboardRead,
  validateRequest({
    query: (query) => validateDashboardReportQuery('dashboard', query),
  }),
  dashboardReportController.getDashboardSummary,
)

export default dashboardRoutes
