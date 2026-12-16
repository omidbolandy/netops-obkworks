import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuditLogService } from '../../src/services/auditLogService.js'
import { AUDIT_ACTIONS } from '../../src/repositories/auditRepository.js'

const auditLogId = '00000000-0000-4000-8000-000000000001'
const actorUserId = '00000000-0000-4000-8000-000000000002'
const targetUserId = '00000000-0000-4000-8000-000000000003'

function auditRow(id = auditLogId) {
  return {
    id,
    occurred_at: new Date('2026-01-15T12:00:00.000Z'),
    actor_user_id: actorUserId,
    actor_label: null,
    action: 'user.role_changed',
    resource_type: 'user',
    resource_id: targetUserId,
    request_id: null,
    summary: 'User Role changed from network-engineer to viewer.',
    password_hash: 'not-safe',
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

test('returns paginated safe Audit records through a read-only transaction', async () => {
  const { transaction, calls } = createTransaction([auditRow(), auditRow(
    '00000000-0000-4000-8000-000000000004',
  )])
  let transactionCount = 0
  const service = createAuditLogService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation(transaction)
    },
  })

  const result = await service.listAuditLogs({ limit: 1, offset: 0 })
  assert.equal(transactionCount, 1)
  assert.deepEqual(result.pagination, { limit: 1, offset: 0, hasMore: true })
  assert.deepEqual(Object.keys(result.auditLogs[0]), [
    'id',
    'occurredAt',
    'actorUserId',
    'actorLabel',
    'action',
    'resourceType',
    'resourceId',
    'requestId',
    'summary',
  ])
  assert.equal(Object.hasOwn(result.auditLogs[0], 'password_hash'), false)
  assert.equal(Object.hasOwn(result.auditLogs[0], 'token_digest'), false)
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /ORDER BY occurred_at DESC, id DESC/)
})

test('passes supported filters as parameters and returns empty pages safely', async () => {
  const { transaction, calls } = createTransaction([])
  const service = createAuditLogService({
    readOnlyTransaction: (operation) => operation(transaction),
  })
  const filters = {
    action: 'user.role_changed',
    actorUserId,
    targetUserId,
    from: '2026-01-01T00:00:00Z',
    to: '2026-02-01T00:00:00+00:00',
  }

  const result = await service.listAuditLogs(filters)
  assert.deepEqual(result, {
    auditLogs: [],
    pagination: { limit: 50, offset: 0, hasMore: false },
  })
  assert.deepEqual(calls[0].values, [
    'user.role_changed',
    actorUserId,
    targetUserId,
    new Date(filters.from),
    new Date(filters.to),
    51,
    0,
  ])
})

test('accepts every defined Audit action in the action filter', async () => {
  let calls = 0
  const service = createAuditLogService({
    readOnlyTransaction: async (operation) => operation({
      async query() {
        calls += 1
        return { rows: [] }
      },
    }),
  })

  for (const action of AUDIT_ACTIONS) {
    await service.listAuditLogs({ action })
  }

  assert.equal(calls, AUDIT_ACTIONS.length)
})

test('enforces pagination, supported action, UUID, and timestamp filter validation', async () => {
  let transactionCalls = 0
  const service = createAuditLogService({
    readOnlyTransaction: async () => {
      transactionCalls += 1
      return null
    },
  })

  for (const filters of [
    { limit: 0 },
    { limit: 101 },
    { offset: -1 },
    { action: 'unapproved.action' },
    { actorUserId: 'not-a-uuid' },
    { targetUserId: 'not-a-uuid' },
    { from: 'yesterday' },
    { from: '2026-02-30T00:00:00Z' },
    { from: '2026-02-01T00:00:00Z', to: '2026-01-01T00:00:00Z' },
  ]) {
    await assert.rejects(service.listAuditLogs(filters))
  }
  await assert.rejects(service.getAuditLog('not-a-uuid'), { code: 'INVALID_AUDIT_LOG_ID' })
  assert.equal(transactionCalls, 0)
})

test('returns detail record, not-found, and sanitized repository errors', async () => {
  const { transaction } = createTransaction([auditRow()])
  const service = createAuditLogService({
    readOnlyTransaction: (operation) => operation(transaction),
  })
  const result = await service.getAuditLog(auditLogId)
  assert.equal(result.id, auditLogId)
  assert.equal(result.action, 'user.role_changed')
  assert.equal(Object.hasOwn(result, 'password_hash'), false)

  const missingService = createAuditLogService({
    readOnlyTransaction: (operation) => operation({
      async query() { return { rows: [] } },
    }),
  })
  await assert.rejects(missingService.getAuditLog(auditLogId), {
    code: 'AUDIT_LOG_NOT_FOUND',
    statusCode: 404,
  })

  const failedService = createAuditLogService({
    readOnlyTransaction: (operation) => operation({
      async query() { throw new Error('private database details') },
    }),
  })
  await assert.rejects(failedService.getAuditLog(auditLogId), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /private database details/)
    return true
  })
})
