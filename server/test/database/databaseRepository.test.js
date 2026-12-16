import assert from 'node:assert/strict'
import test from 'node:test'
import { createDatabaseRepository } from '../../src/repositories/databaseRepository.js'

test('passes SQL and values separately to the database client', async () => {
  let received
  const repository = createDatabaseRepository({
    async query(text, values) {
      received = { text, values }
      return { rows: [{ id: 'user-id' }] }
    },
  })

  const result = await repository.query(
    'SELECT id FROM users WHERE email = $1',
    ['person@example.test'],
  )

  assert.deepEqual(received, {
    text: 'SELECT id FROM users WHERE email = $1',
    values: ['person@example.test'],
  })
  assert.deepEqual(result.rows, [{ id: 'user-id' }])
})

test('replaces raw database errors with a safe application error', async () => {
  const repository = createDatabaseRepository({
    async query() {
      throw new Error('postgres://user:password@host/db')
    },
  })

  await assert.rejects(repository.query('SELECT 1'), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /password|postgres:\/\//)
    return true
  })
})

test('rejects invalid SQL query inputs', async () => {
  const repository = createDatabaseRepository({ query: async () => ({ rows: [] }) })

  await assert.rejects(repository.query('', []), TypeError)
  await assert.rejects(repository.query('SELECT 1', 'not-an-array'), TypeError)
  assert.throws(() => createDatabaseRepository({}), TypeError)
})
