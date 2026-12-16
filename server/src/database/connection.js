import { Pool } from '@neondatabase/serverless'
import { config } from '../config/env.js'
import { AppError } from '../utils/AppError.js'
import { logDatabaseError } from '../utils/logger.js'
import { createDatabaseRepository } from '../repositories/databaseRepository.js'

const INTEGRITY_LOCK_KEY = 2147483000
const INTEGRITY_LOCK_ID = 17001
const USER_ID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function databaseUnavailable() {
  return new AppError('Database operation is unavailable', {
    statusCode: 503,
    code: 'DATABASE_UNAVAILABLE',
  })
}

function createDefaultPool(options) {
  if (
    process.env.OBK_NETOPS_TEST_MODE === '1'
    || (process.env.NODE_TEST_CONTEXT && process.env.NODE_TEST_CONTEXT.length > 0)
  ) {
    throw new Error('Real database Pool creation is disabled in test mode')
  }

  return new Pool(options)
}

export function createDatabase({
  getDatabaseUrl = () => config.databaseUrl,
  createPool = createDefaultPool,
  onDatabaseError = logDatabaseError,
} = {}) {
  let pool
  let closed = false

  function getPool() {
    if (closed) throw databaseUnavailable()

    if (!pool) {
      const connectionString = getDatabaseUrl()
      if (!connectionString) throw databaseUnavailable()
      pool = createPool({ connectionString })
    }

    return pool
  }

  async function runTransaction(operation, prepare, createContext, mapCommitError) {
    if (typeof operation !== 'function') {
      throw new TypeError('Transaction operation must be a function')
    }

    let client
    try {
      client = await getPool().connect()
    } catch {
      throw databaseUnavailable()
    }

    let transactionStarted = false
    let operationError
    let transactionFailed = false
    let result
    let phase = 'begin'
    let releaseFailed = false
    let loggingFailed = false

    try {
      await client.query('BEGIN')
      transactionStarted = true
      phase = 'prepare'
      await prepare(client)
      phase = 'operation'
      result = await operation(createContext(client))
      phase = 'commit'
      await client.query('COMMIT')
      transactionStarted = false
    } catch (error) {
      transactionFailed = true
      if (phase === 'operation') {
        operationError = error
      } else {
        try {
          onDatabaseError({ event: `database_transaction_${phase}_failed`, error })
        } catch {
          loggingFailed = true
        }
        operationError = databaseUnavailable()
        if (phase === 'commit' && typeof mapCommitError === 'function') {
          try {
            operationError = mapCommitError(error) ?? operationError
          } catch (mappingError) {
            try {
              onDatabaseError({
                event: 'database_transaction_commit_error_mapping_failed',
                error: mappingError,
              })
            } catch {
              loggingFailed = true
            }
          }
        }
      }
      if (transactionStarted) {
        try {
          await client.query('ROLLBACK')
        } catch (rollbackError) {
          try {
            onDatabaseError({ event: 'database_transaction_rollback_failed', error: rollbackError })
          } catch {
            loggingFailed = true
          }
        }
      }
    } finally {
      try {
        client.release()
      } catch (releaseError) {
        releaseFailed = true
        try {
          onDatabaseError({ event: 'database_client_release_failed', error: releaseError })
        } catch {
          loggingFailed = true
        }
      }
    }

    if (transactionFailed) throw operationError
    if (releaseFailed || loggingFailed) throw databaseUnavailable()
    return result
  }

  function withReadOnlyTransaction(operation) {
    return runTransaction(
      operation,
      (client) => client.query('SET TRANSACTION READ ONLY'),
      (client) => client,
    )
  }

  function withIntegrityTransaction(operation, { mapCommitError } = {}) {
    return runTransaction(
      operation,
      async (client) => {
        await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED')
        await client.query(
          'SELECT pg_advisory_xact_lock($1, $2)',
          [INTEGRITY_LOCK_KEY, INTEGRITY_LOCK_ID],
        )
      },
      (client) => {
        const repository = createDatabaseRepository(client)

        return Object.freeze({
          query: repository.query,
          async withCredentialUserLocks(userIds, credentialOperation) {
            if (!Array.isArray(userIds) || typeof credentialOperation !== 'function') {
              throw new TypeError('Credential mutations require User IDs and an operation')
            }

            const uniqueUserIds = new Set()
            for (const userId of userIds) {
              if (typeof userId !== 'string' || !USER_ID_PATTERN.test(userId)) {
                throw new TypeError('Credential mutations require valid User IDs')
              }
              uniqueUserIds.add(userId.toLowerCase())
            }

            const sortedUserIds = [...uniqueUserIds].sort()
            for (const userId of sortedUserIds) {
              await repository.query(
                'SELECT id FROM users WHERE id = $1 FOR UPDATE',
                [userId],
              )
            }

            return credentialOperation(repository)
          },
        })
      },
      mapCommitError,
    )
  }

  function withTransaction(operation) {
    return withIntegrityTransaction(operation)
  }

  async function close() {
    if (closed) return
    closed = true
    if (pool) {
      try {
        await pool.end()
      } catch (error) {
        onDatabaseError({ event: 'database_pool_close_failed', error })
        throw databaseUnavailable()
      }
    }
  }

  return Object.freeze({
    withTransaction,
    withIntegrityTransaction,
    withReadOnlyTransaction,
    close,
  })
}

const database = createDatabase()

export const withTransaction = (operation) => database.withTransaction(operation)
export const withIntegrityTransaction = (operation, options) =>
  database.withIntegrityTransaction(operation, options)
export const withReadOnlyTransaction = (operation) => database.withReadOnlyTransaction(operation)
export const closeDatabase = () => database.close()
