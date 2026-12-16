import assert from 'node:assert/strict'
import test from 'node:test'
import { createUserManagementService } from '../../src/services/userManagementService.js'

const userId = '00000000-0000-4000-8000-000000000001'

function userRow(id = userId) {
  return {
    id,
    email: 'admin@example.test',
    display_name: 'Admin',
    role_code: 'admin',
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-02T00:00:00.000Z'),
    password_hash: 'must-not-be-returned',
    credential_status: 'active',
    token_digest: Buffer.alloc(32),
  }
}

function createTransaction(rows) {
  const calls = []
  const transaction = {
    async query(text, values) {
      calls.push({ text, values })
      return { rows }
    },
  }
  return { transaction, calls }
}

test('lists users through read-only transaction with stable pagination and safe fields', async () => {
  const { transaction, calls } = createTransaction([
    userRow(userId),
    userRow('00000000-0000-4000-8000-000000000002'),
  ])
  const transactions = []
  const service = createUserManagementService({
    readOnlyTransaction: async (operation) => {
      transactions.push('read-only')
      return operation(transaction)
    },
  })

  const result = await service.listUsers({ limit: 1, offset: 10 })

  assert.deepEqual(transactions, ['read-only'])
  assert.deepEqual(calls[0].values, [2, 10])
  assert.match(calls[0].text, /ORDER BY lower\(btrim\(app_user\.email\)\) ASC, app_user\.id ASC/)
  assert.doesNotMatch(calls[0].text, /password_hash|token_digest|user_credentials/i)
  assert.deepEqual(result, {
    users: [{
      id: userId,
      email: 'admin@example.test',
      displayName: 'Admin',
      roleCode: 'admin',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    }],
    pagination: { limit: 1, offset: 10, hasMore: true },
  })
  assert.equal(Object.hasOwn(result.users[0], 'password_hash'), false)
  assert.equal(Object.hasOwn(result.users[0], 'credential_status'), false)
})

test('retrieves one safe User and returns a not-found error for missing IDs', async () => {
  const transaction = {
    async query(_text, values) {
      return { rows: values[0] === userId ? [userRow()] : [] }
    },
  }
  const service = createUserManagementService({
    readOnlyTransaction: (operation) => operation(transaction),
  })

  const result = await service.getUser(userId)
  assert.deepEqual(Object.keys(result), [
    'id',
    'email',
    'displayName',
    'roleCode',
    'createdAt',
    'updatedAt',
  ])
  await assert.rejects(service.getUser('00000000-0000-4000-8000-000000000002'), {
    code: 'USER_NOT_FOUND',
    statusCode: 404,
  })
})

test('rejects invalid User IDs and pagination before opening a transaction', async () => {
  let transactionCalls = 0
  const service = createUserManagementService({
    readOnlyTransaction: async () => {
      transactionCalls += 1
      return null
    },
  })

  await assert.rejects(service.getUser('not-a-uuid'), { code: 'INVALID_USER_ID' })
  for (const pagination of [
    { limit: 0, offset: 0 },
    { limit: 101, offset: 0 },
    { limit: 10, offset: -1 },
  ]) {
    await assert.rejects(service.listUsers(pagination), { code: 'INVALID_PAGINATION' })
  }
  assert.equal(transactionCalls, 0)
})
