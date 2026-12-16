import { checkDatabaseConnection } from '../repositories/healthRepository.js'
import { AppError } from '../utils/AppError.js'

export async function getDatabaseHealth() {
  try {
    const connected = await checkDatabaseConnection()
    if (!connected) {
      return { status: 'unavailable', database: 'unconfigured' }
    }

    return { status: 'ok', database: 'connected' }
  } catch {
    throw new AppError('Database connectivity check failed', {
      statusCode: 503,
      code: 'DATABASE_UNAVAILABLE',
    })
  }
}
