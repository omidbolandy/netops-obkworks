import { Router } from 'express'
import { topologyController } from '../controllers/topologyController.js'
import { createAuthorize } from '../middlewares/authorize.js'
import { requireSession } from '../middlewares/requireSession.js'
import { validateRequest } from '../middlewares/validateRequest.js'
import { validateTopologyQuery } from '../validation/topologyQuery.js'

const topologyRoutes = Router()
const requireTopologyRead = createAuthorize('topology', 'read')

topologyRoutes.get(
  '/',
  requireSession,
  requireTopologyRead,
  validateRequest({ query: validateTopologyQuery }),
  topologyController.getTopology,
)

export default topologyRoutes
