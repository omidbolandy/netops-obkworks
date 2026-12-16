import assert from 'node:assert/strict'
import test from 'node:test'
import { createDatabase } from '../../src/database/connection.js'

function createPool(client) {
  const calls = []
  return {
    calls,
    pool: {
      async connect() {
        calls.push('connect')
        return client
      },
      async end() {
        calls.push('end')
      },
    },
  }
}

test('does not initialize the pool or read DATABASE_URL until used', async () => {
  let poolCreated = false
  let urlRead = false
  const database = createDatabase({
    getDatabaseUrl() {
      urlRead = true
      return 'postgresql://test.invalid/db'
    },
    createPool() {
      poolCreated = true
      throw new Error('Pool must not be initialized')
    },
  })

  assert.equal(poolCreated, false)
  assert.equal(urlRead, false)
  await database.close()
  assert.equal(poolCreated, false)
})

test('begins and commits a read-only transaction and releases the client', async () => {
  const calls = []
  const client = {
    async query(statement) {
      calls.push(statement)
      return { rows: [] }
    },
    release() {
      calls.push('release')
    },
  }
  const { pool, calls: poolCalls } = createPool(client)
  let poolOptions
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool(options) {
      poolOptions = options
      return pool
    },
  })

  const value = await database.withReadOnlyTransaction(async (transactionClient) => {
    assert.equal(transactionClient, client)
    return 'committed'
  })

  assert.equal(value, 'committed')
  assert.deepEqual(poolOptions, { connectionString: 'postgresql://test.invalid/db' })
  assert.deepEqual(poolCalls, ['connect'])
  assert.deepEqual(calls, ['BEGIN', 'SET TRANSACTION READ ONLY', 'COMMIT', 'release'])
})

test('initializes integrity transactions before invoking the callback', async () => {
  const calls = []
  const client = {
    async query(statement, values) {
      calls.push({ statement, values })
      return { rows: [] }
    },
    release() {
      calls.push({ statement: 'release' })
    },
  }
  const { pool, calls: poolCalls } = createPool(client)
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => pool,
  })

  await database.withTransaction(async (repository) => {
    calls.push({ statement: 'callback' })
    assert.equal(typeof repository.query, 'function')
    assert.equal(typeof repository.withCredentialUserLocks, 'function')
  })

  assert.deepEqual(poolCalls, ['connect'])
  assert.deepEqual(calls, [
    { statement: 'BEGIN', values: undefined },
    { statement: 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED', values: undefined },
    {
      statement: 'SELECT pg_advisory_xact_lock($1, $2)',
      values: [2147483000, 17001],
    },
    { statement: 'callback' },
    { statement: 'COMMIT', values: undefined },
    { statement: 'release' },
  ])
})

test('does not invoke integrity callback when isolation setup or advisory locking fails', async () => {
  for (const failedStatement of [
    'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
    'SELECT pg_advisory_xact_lock($1, $2)',
  ]) {
    const calls = []
    const logged = []
    let callbackInvoked = false
    const client = {
      async query(statement, values) {
        calls.push({ statement, values })
        if (statement === failedStatement) throw new Error('test setup failed')
        return { rows: [] }
      },
      release() {
        calls.push({ statement: 'release' })
      },
    }
    const { pool } = createPool(client)
    const database = createDatabase({
      getDatabaseUrl: () => 'postgresql://test.invalid/db',
      createPool: () => pool,
      onDatabaseError: (event) => logged.push(event),
    })

    await assert.rejects(database.withIntegrityTransaction(async () => {
      callbackInvoked = true
    }), (error) => {
      assert.equal(error.code, 'DATABASE_UNAVAILABLE')
      assert.doesNotMatch(error.message, /test setup failed/)
      return true
    })

    assert.equal(callbackInvoked, false)
    assert.equal(logged.length, 1)
    assert.equal(logged[0].event, 'database_transaction_prepare_failed')
    assert.equal(calls.at(-1).statement, 'release')
    assert.equal(calls.at(-2).statement, 'ROLLBACK')
  }
})

test('sanitizes COMMIT failures, attempts rollback, and releases the client', async () => {
  const calls = []
  const logged = []
  const client = {
    async query(statement) {
      calls.push(statement)
      if (statement === 'COMMIT') throw new Error('database commit details')
    },
    release() {
      calls.push('release')
    },
  }
  const { pool } = createPool(client)
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => pool,
    onDatabaseError: (event) => logged.push(event),
  })

  await assert.rejects(database.withIntegrityTransaction(async () => {}), (error) => {
    assert.equal(error.code, 'DATABASE_UNAVAILABLE')
    assert.doesNotMatch(error.message, /database commit details/)
    return true
  })

  assert.deepEqual(calls, [
    'BEGIN',
    'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
    'SELECT pg_advisory_xact_lock($1, $2)',
    'COMMIT',
    'ROLLBACK',
    'release',
  ])
  assert.equal(logged.length, 1)
  assert.equal(logged[0].event, 'database_transaction_commit_failed')
})

test('falls back safely when the scoped COMMIT error mapper fails', async () => {
  const calls = []
  const logged = []
  const client = {
    async query(statement) {
      calls.push(statement)
      if (statement === 'COMMIT') throw new Error('private commit details')
    },
    release() {
      calls.push('release')
    },
  }
  const { pool } = createPool(client)
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => pool,
    onDatabaseError: (event) => logged.push(event),
  })

  await assert.rejects(database.withIntegrityTransaction(async () => {}, {
    mapCommitError() {
      throw new Error('mapper details')
    },
  }), (error) => {
    assert.equal(error.code, 'DATABASE_UNAVAILABLE')
    assert.doesNotMatch(error.message, /private commit details|mapper details/)
    return true
  })

  assert.deepEqual(calls, [
    'BEGIN',
    'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
    'SELECT pg_advisory_xact_lock($1, $2)',
    'COMMIT',
    'ROLLBACK',
    'release',
  ])
  assert.deepEqual(logged.map(({ event }) => event), [
    'database_transaction_commit_failed',
    'database_transaction_commit_error_mapping_failed',
  ])
})

test('releases the client when database error reporting fails', async () => {
  const calls = []
  const client = {
    async query(statement) {
      calls.push(statement)
      if (statement === 'COMMIT') throw new Error('database commit details')
    },
    release() {
      calls.push('release')
    },
  }
  const { pool } = createPool(client)
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => pool,
    onDatabaseError() {
      throw new Error('logger failed')
    },
  })

  await assert.rejects(database.withIntegrityTransaction(async () => {}), (error) => {
    assert.equal(error.code, 'DATABASE_UNAVAILABLE')
    assert.doesNotMatch(error.message, /database commit details|logger failed/)
    return true
  })

  assert.deepEqual(calls.slice(-3), ['COMMIT', 'ROLLBACK', 'release'])
})

test('locks credential Users once in ascending UUID order after advisory setup', async () => {
  const calls = []
  const client = {
    async query(statement, values) {
      calls.push({ statement, values })
      return { rows: [] }
    },
    release() {
      calls.push({ statement: 'release' })
    },
  }
  const { pool } = createPool(client)
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => pool,
  })
  const userA = '00000000-0000-4000-8000-000000000001'
  const userB = '00000000-0000-4000-8000-000000000002'
  const suppliedUserIds = [userB, userA.toUpperCase(), userB]

  await database.withIntegrityTransaction(async (transaction) => {
    await transaction.withCredentialUserLocks(suppliedUserIds, async (repository) => {
      calls.push({ statement: 'credential mutation' })
      await repository.query(
        'UPDATE user_credentials SET password_hash = $1 WHERE user_id = $2',
        ['test-only-hash', userB],
      )
    })
  })

  assert.deepEqual(calls.map(({ statement }) => statement), [
    'BEGIN',
    'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
    'SELECT pg_advisory_xact_lock($1, $2)',
    'SELECT id FROM users WHERE id = $1 FOR UPDATE',
    'SELECT id FROM users WHERE id = $1 FOR UPDATE',
    'credential mutation',
    'UPDATE user_credentials SET password_hash = $1 WHERE user_id = $2',
    'COMMIT',
    'release',
  ])
  assert.deepEqual(calls[3].values, [userA])
  assert.deepEqual(calls[4].values, [userB])
})

test('does not run credential mutation if ordered User locking fails', async () => {
  const calls = []
  const client = {
    async query(statement) {
      calls.push(statement)
      if (statement.includes('FOR UPDATE')) throw new Error('row lock failed')
      return { rows: [] }
    },
    release() {
      calls.push('release')
    },
  }
  const { pool } = createPool(client)
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => pool,
  })
  let credentialMutationInvoked = false

  await assert.rejects(database.withIntegrityTransaction(async (transaction) => {
    await transaction.withCredentialUserLocks(
      ['00000000-0000-4000-8000-000000000001'],
      async () => {
        credentialMutationInvoked = true
      },
    )
  }), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /row lock failed/)
    return true
  })

  assert.equal(credentialMutationInvoked, false)
  assert.equal(calls.at(-2), 'ROLLBACK')
  assert.equal(calls.at(-1), 'release')
})

test('rejects invalid credential User IDs before issuing row-lock queries', async () => {
  const calls = []
  const client = {
    async query(statement) {
      calls.push(statement)
      return { rows: [] }
    },
    release() {
      calls.push('release')
    },
  }
  const { pool } = createPool(client)
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => pool,
  })

  await assert.rejects(database.withIntegrityTransaction(async (transaction) => {
    await transaction.withCredentialUserLocks(['not-a-uuid'], async () => {})
  }), TypeError)

  assert.deepEqual(calls, [
    'BEGIN',
    'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
    'SELECT pg_advisory_xact_lock($1, $2)',
    'ROLLBACK',
    'release',
  ])
})

test('rolls back after operation failure, releases the client, and preserves the original error', async () => {
  const calls = []
  const failure = new Error('operation failed')
  const client = {
    async query(statement) {
      calls.push(statement)
      if (statement === 'ROLLBACK') throw new Error('rollback failed')
    },
    release() {
      calls.push('release')
    },
  }
  const logged = []
  const { pool } = createPool(client)
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => pool,
    onDatabaseError: (event) => logged.push(event),
  })

  await assert.rejects(database.withReadOnlyTransaction(async () => {
    throw failure
  }), (error) => error === failure)

  assert.deepEqual(calls, ['BEGIN', 'SET TRANSACTION READ ONLY', 'ROLLBACK', 'release'])
  assert.equal(logged.length, 1)
  assert.equal(logged[0].event, 'database_transaction_rollback_failed')
  assert.equal(logged[0].error.message, 'rollback failed')
})

test('releases the client after a BEGIN failure', async () => {
  const calls = []
  const client = {
    async query(statement) {
      calls.push(statement)
      throw new Error('begin failed')
    },
    release() {
      calls.push('release')
    },
  }
  const { pool } = createPool(client)
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => pool,
    onDatabaseError: () => {},
  })

  await assert.rejects(database.withReadOnlyTransaction(async () => assert.fail('must not run')))
  assert.deepEqual(calls, ['BEGIN', 'release'])
})

test('sanitizes connection failures and closes the pool once', async () => {
  let endCount = 0
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://private-user:private-password@test.invalid/db',
    createPool: () => ({
      async connect() {
        throw new Error('password=must-not-leak')
      },
      async end() {
        endCount += 1
      },
    }),
  })

  await assert.rejects(database.withReadOnlyTransaction(async () => {}), (error) => {
    assert.equal(error.code, 'DATABASE_UNAVAILABLE')
    assert.doesNotMatch(error.message, /private-password|must-not-leak/)
    return true
  })

  await database.close()
  await database.close()
  assert.equal(endCount, 1)
})

test('module import does not connect to Neon', async () => {
  const { Pool } = await import('@neondatabase/serverless')
  const originalConnect = Pool.prototype.connect
  let connectionAttempts = 0
  Pool.prototype.connect = function (...args) {
    connectionAttempts += 1
    return originalConnect.apply(this, args)
  }

  try {
    await import(`../../src/database/connection.js?no-connect=${Date.now()}`)
    assert.equal(connectionAttempts, 0)
  } finally {
    Pool.prototype.connect = originalConnect
  }
})
