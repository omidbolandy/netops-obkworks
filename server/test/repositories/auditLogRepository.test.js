import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuditLogRepository } from '../../src/repositories/auditLogRepository.js'

const auditLogId = '00000000-0000-4000-8000-000000000001'
const actorUserId = '00000000-0000-4000-8000-000000000002'
const targetUserId = '00000000-0000-4000-8000-000000000003'

function createClient(rows = []) {
  const calls = []
  return {
    calls,
    client: {
      async query(text, values) {
        calls.push({ text, values })
        return { rows }
      },
    },
  }
}

test('builds parameterized Audit filters with deterministic ordering and pagination', async () => {
  const { calls, client } = createClient([])
  const repository = createAuditLogRepository(client)
  const from = new Date('2026-01-01T00:00:00.000Z')
  const to = new Date('2026-02-01T00:00:00.000Z')

  await repository.listAuditLogs({
    action: 'user.role_changed',
    actorUserId,
    targetUserId,
    from,
    to,
    limit: 25,
    offset: 50,
  })

  assert.deepEqual(calls[0].values, [
    'user.role_changed',
    actorUserId,
    targetUserId,
    from,
    to,
    26,
    50,
  ])
  assert.match(calls[0].text, /action = \$1/)
  assert.match(calls[0].text, /actor_user_id = \$2/)
  assert.match(calls[0].text, /resource_id = \$3/)
  assert.match(calls[0].text, /resource_type = 'user'/)
  assert.match(calls[0].text, /occurred_at >= \$4/)
  assert.match(calls[0].text, /occurred_at <= \$5/)
  assert.match(calls[0].text, /ORDER BY occurred_at DESC, id DESC\s+LIMIT \$6 OFFSET \$7/)
  assert.doesNotMatch(calls[0].text, /INSERT|UPDATE|DELETE/i)
})

test('selects only the active Audit columns and parameterizes detail lookup', async () => {
  const { calls, client } = createClient([])
  const repository = createAuditLogRepository(client)
  await repository.findAuditLogById(auditLogId)

  assert.deepEqual(calls[0].values, [auditLogId])
  assert.match(calls[0].text, /id,\s+occurred_at,\s+actor_user_id,\s+actor_label,\s+action,\s+resource_type,\s+resource_id,\s+request_id,\s+summary/)
  assert.match(calls[0].text, /WHERE id = \$1/)
  assert.doesNotMatch(calls[0].text, /password|credential|token_digest/i)
  assert.doesNotMatch(calls[0].text, /INSERT|UPDATE|DELETE/i)
})
