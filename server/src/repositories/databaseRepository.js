import { AppError } from '../utils/AppError.js'

export function createDatabaseRepository(client) {
  if (!client || typeof client.query !== 'function') {
    throw new TypeError('A database query client is required')
  }

  async function query(text, values = []) {
    if (typeof text !== 'string' || text.trim() === '' || !Array.isArray(values)) {
      throw new TypeError('Database queries require SQL text and a values array')
    }

    try {
      return await client.query(text, values)
    } catch (error) {
      throw new AppError('Database operation failed', {
        statusCode: 500,
        code: 'DATABASE_OPERATION_FAILED',
        cause: error,
      })
    }
  }

  return Object.freeze({ query })
}
