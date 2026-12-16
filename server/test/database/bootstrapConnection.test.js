import assert from 'node:assert/strict'
import test from 'node:test'
import { createBootstrapDatabase } from '../../src/database/bootstrapConnection.js'

const expectedIdentity = {
  session_user: 'obk_netops_bootstrap',
  current_user: 'obk_netops_bootstrap',
  current_database: 'neondb',
  role_setting: 'none',
  transaction_read_only: 'off',
}
const testUrl = 'postgresql://test.invalid/neondb'

test('requires BOOTSTRAP_DATABASE_URL and never falls back to other connection variables', () => {
  let poolCreations = 0

  for (const environment of [
    {},
    { DATABASE_URL: testUrl },
    { DBMATE_DATABASE_URL: testUrl },
    { ROLE_SEED_DATABASE_URL: testUrl },
    {
      DATABASE_URL: testUrl,
      DBMATE_DATABASE_URL: testUrl,
      ROLE_SEED_DATABASE_URL: testUrl,
    },
  ]) {
    assert.throws(
      () => createBootstrapDatabase({
        environment,
        createPool: () => { poolCreations += 1 },
      }),
      { code: 'BOOTSTRAP_DATABASE_CONFIG_INVALID' },
    )
  }

  assert.equal(poolCreations, 0)
})

test('rejects malformed or non-PostgreSQL connection configuration without revealing it', () => {
  for (const connectionString of [
    '',
    'not a URL',
    'https://test.invalid/neondb',
    'postgresql://',
    'postgresql://test.invalid/',
  ]) {
    assert.throws(
      () => createBootstrapDatabase({
        environment: { BOOTSTRAP_DATABASE_URL: connectionString },
        createPool: () => {
          throw new Error('Pool must not be constructed for invalid configuration')
        },
      }),
      { code: 'BOOTSTRAP_DATABASE_CONFIG_INVALID' },
    )
  }
})

test('acquires identity and transaction work on the same dedicated client', async () => {
  const calls = []
  let connectedClient
  let poolOptions
  const client = {
    async query(text, values) {
      calls.push({ text, values, client: this })
      if (text.includes('SELECT session_user, current_user, current_database()')) {
        return { rows: [expectedIdentity] }
      }
      return { command: text.split(' ')[0], rows: [] }
    },
    release() {
      calls.push({ text: 'release', client: this })
    },
  }
  const database = createBootstrapDatabase({
    environment: { BOOTSTRAP_DATABASE_URL: testUrl },
    createPool: (options) => {
      poolOptions = options
      return {
        connect: async () => {
          connectedClient = client
          return client
        },
        end: async () => {},
      }
    },
  })

  await database.withIntegrityTransaction(async (transaction) => {
    assert.equal(typeof transaction.query, 'function')
    await transaction.query('SELECT id FROM public.users LIMIT 1')
  })

  assert.deepEqual(poolOptions, { connectionString: testUrl })
  assert.ok(calls.every(({ client: queryClient }) => queryClient === connectedClient))
  assert.deepEqual(calls.map(({ text }) => text), [
    "SELECT session_user, current_user, current_database(), current_setting('role') AS role_setting, current_setting('transaction_read_only') AS transaction_read_only",
    'BEGIN',
    'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
    'SELECT id FROM public.users LIMIT 1',
    'COMMIT',
    'release',
  ])
  assert.equal(calls.some(({ text }) => text.includes('pg_advisory_xact_lock')), false)
  await database.close()
})

test('identity mismatch performs no transaction setup and releases the client', async () => {
  for (const identity of [
    { ...expectedIdentity, current_user: 'obk_netops_runtime' },
    { ...expectedIdentity, current_database: 'otherdb' },
    { ...expectedIdentity, session_user: 'other_role' },
    { ...expectedIdentity, role_setting: 'obk_netops_bootstrap' },
    { ...expectedIdentity, transaction_read_only: 'on' },
  ]) {
    const calls = []
    const database = createBootstrapDatabase({
      environment: { BOOTSTRAP_DATABASE_URL: testUrl },
      createPool: () => ({
        connect: async () => ({
          async query(text) {
            calls.push(text)
            if (text.includes('SELECT session_user, current_user, current_database()')) {
              return { rows: [identity] }
            }
            return { command: text.split(' ')[0], rows: [] }
          },
          release() {
            calls.push('release')
          },
        }),
        end: async () => {},
      }),
    })

    await assert.rejects(
      database.withIntegrityTransaction(async () => {
        throw new Error('The operation must not execute')
      }),
      { code: 'BOOTSTRAP_DATABASE_IDENTITY_MISMATCH' },
    )
    assert.deepEqual(calls, [
      "SELECT session_user, current_user, current_database(), current_setting('role') AS role_setting, current_setting('transaction_read_only') AS transaction_read_only",
      'release',
    ])
    await database.close()
  }
})

test('sanitizes connection failures and reports only a fixed event and error class', async () => {
  const connectionMarker = 'NEVER_PRINT_THIS'
  const logged = []
  const database = createBootstrapDatabase({
    environment: {
      BOOTSTRAP_DATABASE_URL: `postgresql://test.invalid/neondb?marker=${connectionMarker}`,
    },
    createPool: () => ({
      connect: async () => {
        throw new Error(`connection failed ${connectionMarker}`)
      },
      end: async () => {},
    }),
    onDatabaseError: ({ event, error }) => {
      logged.push({ event, errorType: error.name })
    },
  })

  await assert.rejects(
    database.withIntegrityTransaction(async () => {}),
    { code: 'DATABASE_UNAVAILABLE', message: /dedicated database configuration/ },
  )
  assert.deepEqual(logged, [{
    event: 'bootstrap_database_connection_failed',
    errorType: 'Error',
  }])
  assert.doesNotMatch(JSON.stringify(logged), new RegExp(connectionMarker))
  await database.close()
})
