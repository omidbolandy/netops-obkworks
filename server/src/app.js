import express, { Router } from 'express'
import authRoutes from './routes/authRoutes.js'
import auditLogRoutes from './routes/auditLogRoutes.js'
import connectionRoutes from './routes/connectionRoutes.js'
import dashboardRoutes from './routes/dashboardRoutes.js'
import deviceTypeRoutes from './routes/deviceTypeRoutes.js'
import deviceRoutes from './routes/deviceRoutes.js'
import healthRoutes from './routes/healthRoutes.js'
import interfaceIpAssignmentRoutes from './routes/interfaceIpAssignmentRoutes.js'
import interfaceRoutes from './routes/interfaceRoutes.js'
import interfaceVlanMembershipRoutes from './routes/interfaceVlanMembershipRoutes.js'
import ipAddressRoutes from './routes/ipAddressRoutes.js'
import networkPrefixRoutes from './routes/networkPrefixRoutes.js'
import reportRoutes from './routes/reportRoutes.js'
import rackRoutes from './routes/rackRoutes.js'
import rackPlacementRoutes from './routes/rackPlacementRoutes.js'
import siteRoutes from './routes/siteRoutes.js'
import topologyRoutes from './routes/topologyRoutes.js'
import userManagementRoutes from './routes/userManagementRoutes.js'
import vlanRoutes from './routes/vlanRoutes.js'
import { errorMiddleware } from './middlewares/errorMiddleware.js'
import { requireSameOrigin } from './middlewares/requireCsrf.js'
import { attachRequestContext } from './middlewares/requestContext.js'
import { markLoginPostRoute } from './utils/loginRouteMatch.js'
import { setApiNoStore } from './middlewares/apiCachePolicy.js'
import { notFoundMiddleware } from './middlewares/notFoundMiddleware.js'

const app = express()

app.disable('x-powered-by')
app.use('/api/v1', attachRequestContext)
app.use('/api/v1', setApiNoStore)
const loginOriginRoutes = Router()
loginOriginRoutes.post('/login', requireSameOrigin, markLoginPostRoute)
app.use('/api/v1/auth', loginOriginRoutes)
app.use(express.json({ limit: '16kb' }))
app.use('/api/v1/auth', authRoutes)
app.use('/api/v1/audit-logs', auditLogRoutes)
app.use('/api/v1/connections', connectionRoutes)
app.use('/api/v1/dashboard', dashboardRoutes)
app.use('/api/v1/device-types', deviceTypeRoutes)
app.use('/api/v1/devices', deviceRoutes)
app.use('/api/v1/health', healthRoutes)
app.use('/api/v1/interfaces', interfaceRoutes)
app.use('/api/v1/interface-ip-assignments', interfaceIpAssignmentRoutes)
app.use('/api/v1/interface-vlan-memberships', interfaceVlanMembershipRoutes)
app.use('/api/v1/ip-addresses', ipAddressRoutes)
app.use('/api/v1/network-prefixes', networkPrefixRoutes)
app.use('/api/v1/racks', rackRoutes)
app.use('/api/v1/reports', reportRoutes)
app.use('/api/v1/rack-placements', rackPlacementRoutes)
app.use('/api/v1/sites', siteRoutes)
app.use('/api/v1/topology', topologyRoutes)
app.use('/api/v1/vlans', vlanRoutes)
app.use('/api/v1/users', userManagementRoutes)
app.use(notFoundMiddleware)
app.use(errorMiddleware)

export default app
