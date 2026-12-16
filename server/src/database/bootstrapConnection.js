import { Pool } from '@neondatabase/serverless'
import { AppError } from '../utils/AppError.js'
import { logDatabaseError } from '../utils/logger.js'
import { createDatabaseRepository } from '../repositories/databaseRepository.js'

const EXPECTED_USER = 'obk_netops_bootstrap'
const EXPECTED_DATABASE = 'neondb'

function bootstrapError(message, code) {
  return new AppError(message, { statusCode: 503, code })
}

function validateBootstrapConnectionString(connectionString) {
  if (typeof connectionString !== 'string' || connectionString.trim() === '') {
    throw bootstrapError(
      'Bootstrap requires its dedicated database configuration.',
      'BOOTSTRAP_DATABASE_CONFIG_INVALID',
    )
  }

  try {
    const url = new URL(connectionString)
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol)
      || !url.hostname
      || !url.pathname.slice(1)
    ) {
      throw new Error('Invalid PostgreSQL URL structure')
    }
  } catch {
    throw bootstrapError(
      'Bootstrap database configuration is invalid.',
      'BOOTSTRAP_DATABASE_CONFIG_INVALID',
    )
  }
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

export function createBootstrapDatabase({
  environment = process.env,
  createPool = createDefaultPool,
  onDatabaseError = logDatabaseError,
} = {}) {
  const connectionString = environment.BOOTSTRAP_DATABASE_URL
  validateBootstrapConnectionString(connectionString)

  let pool
  let closed = false

  function reportDatabaseError(event, error) {
    try {
      onDatabaseError({ event, error })
    } catch {
      return
    }
  }

  function getPool() {
    if (closed) {
      throw bootstrapError('Bootstrap database resources are closed.', 'DATABASE_UNAVAILABLE')
    }
    if (!pool) pool = createPool({ connectionString })
    return pool
  }

  async function withIntegrityTransaction(operation) {
    if (typeof operation !== 'function') {
      throw new TypeError('Transaction operation must be a function')
    }

    let client
    try {
      client = await getPool().connect()
    } catch (error) {
      reportDatabaseError('bootstrap_database_connection_failed', error)
      throw bootstrapError(
        'Bootstrap could not connect using its dedicated database configuration.',
        'DATABASE_UNAVAILABLE',
      )
    }

    let transactionStarted = false
    let committed = false
    let stage = 'identity'
    let result
    let operationError
    let rollbackFailed = false

    try {
      const identityResult = await client.query(
        "SELECT session_user, current_user, current_database(), current_setting('role') AS role_setting, current_setting('transaction_read_only') AS transaction_read_only",
      )
      const identity = identityResult.rows[0]
      if (
        identity?.session_user !== EXPECTED_USER
        || identity?.current_user !== EXPECTED_USER
        || identity?.current_database !== EXPECTED_DATABASE
        || identity?.role_setting !== 'none'
        || identity?.transaction_read_only !== 'off'
      ) {
        throw bootstrapError(
          'Bootstrap stopped because the connected database identity does not match the approved target.',
          'BOOTSTRAP_DATABASE_IDENTITY_MISMATCH',
        )
      }

      stage = 'begin'
      transactionStarted = true
      const beginResult = await client.query('BEGIN')
      if (beginResult?.command !== 'BEGIN') {
        throw new Error('BOOTSTRAP_BEGIN_RESULT_INVALID')
      }
      const isolationResult = await client.query(
        'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
      )
      if (isolationResult?.command !== 'SET') {
        throw new Error('BOOTSTRAP_ISOLATION_RESULT_INVALID')
      }

      stage = 'operation'
      result = await operation(createDatabaseRepository(client))

      stage = 'commit'
      const commitResult = await client.query('COMMIT')
      if (commitResult?.command !== 'COMMIT') {
        throw new Error('BOOTSTRAP_COMMIT_RESULT_INVALID')
      }
      transactionStarted = false
      committed = true
    } catch (error) {
      if (stage === 'commit') {
        reportDatabaseError('bootstrap_commit_outcome_unknown', error)
        operationError = bootstrapError(
          'Bootstrap COMMIT outcome is uncertain. Perform a separate read-only status verification before any retry.',
          'BOOTSTRAP_COMMIT_OUTCOME_UNKNOWN',
        )
      } else if (error instanceof AppError) {
        operationError = error
      } else if (stage === 'operation') {
        operationError = bootstrapError(
          'Bootstrap database operation failed.',
          'DATABASE_OPERATION_FAILED',
        )
      } else {
        reportDatabaseError(`bootstrap_${stage}_failed`, error)
        operationError = bootstrapError('Bootstrap database operation is unavailable.', 'DATABASE_UNAVAILABLE')
      }

      if (transactionStarted) {
        try {
          const rollbackResult = await client.query('ROLLBACK')
          if (rollbackResult?.command !== 'ROLLBACK') rollbackFailed = true
        } catch (rollbackError) {
          rollbackFailed = true
          reportDatabaseError('bootstrap_rollback_failed', rollbackError)
        }
      }

      if (rollbackFailed && stage !== 'commit') {
        operationError = bootstrapError(
          'Bootstrap ROLLBACK outcome is uncertain. Perform a separate read-only status verification before any retry.',
          'BOOTSTRAP_ROLLBACK_OUTCOME_UNKNOWN',
        )
      }
    } finally {
      try {
        client.release()
      } catch (releaseError) {
        reportDatabaseError('bootstrap_client_release_failed', releaseError)
        if (!operationError) {
          operationError = bootstrapError(
            committed
              ? 'Bootstrap committed, but connection cleanup failed. Verify status before any retry.'
              : 'Bootstrap connection cleanup failed.',
            committed ? 'BOOTSTRAP_COMMITTED_CLEANUP_FAILED' : 'BOOTSTRAP_CLEANUP_FAILED',
          )
        }
      }
    }

    if (operationError) throw operationError
    return result
  }

  async function close() {
    if (closed) return
    closed = true
    if (!pool) return
    try {
      await pool.end()
    } catch (error) {
      reportDatabaseError('bootstrap_pool_close_failed', error)
      throw bootstrapError('Bootstrap database cleanup failed.', 'BOOTSTRAP_CLEANUP_FAILED')
    }
  }

  return Object.freeze({ withIntegrityTransaction, close })
}
