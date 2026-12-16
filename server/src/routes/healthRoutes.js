import { Router } from 'express'
import {
  getApiHealth,
  getDatabaseHealthStatus,
} from '../controllers/healthController.js'

const healthRoutes = Router()

healthRoutes.get('/', getApiHealth)
healthRoutes.get('/database', getDatabaseHealthStatus)

export default healthRoutes
