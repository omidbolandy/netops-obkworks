import { getDatabaseHealth } from '../services/healthService.js'

export function getApiHealth(_request, response) {
  response.status(200).json({
    status: 'ok',
    service: 'obk-netops-api',
  })
}

export async function getDatabaseHealthStatus(_request, response, next) {
  try {
    const health = await getDatabaseHealth()
    const statusCode = health.status === 'ok' ? 200 : 503
    response.status(statusCode).json(health)
  } catch (error) {
    next(error)
  }
}
