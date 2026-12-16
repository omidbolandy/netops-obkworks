import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuthRepository } from '../../src/repositories/authRepository.js'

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

test('looks up credentials using canonical email and parameterized SQL', async () => {
  const row = { user_id: 'user-id', password_hash: 'hash', status: 'active' }
  const { client, calls } = createClient([row])
  const repository = createAuthRepository(client)

  assert.deepEqual(await repository.findCredentialByCanonicalEmail('person@example.test'), row)
  assert.match(calls[0].text, /lower\(btrim\(u\.email\)\) = \$1/)
  assert.deepEqual(calls[0].values, ['person@example.test'])
})

test('persists only digest and fixes absolute expiry at session creation', async () => {
  const { client, calls } = createClient([{ id: 'session-id' }])
  const repository = createAuthRepository(client)
  const digest = Buffer.alloc(32, 7)

  await repository.createSession({
    id: 'session-id',
    userId: 'user-id',
    tokenDigest: digest,
  })

  assert.match(calls[0].text, /clock_timestamp\(\) AS at/)
  assert.match(calls[0].text, /at \+ INTERVAL '8 hours'/)
  assert.match(calls[0].text, /token_digest/)
  assert.doesNotMatch(calls[0].text, /session_token|raw_token/i)
  assert.deepEqual(calls[0].values, ['session-id', 'user-id', digest])
})

test('validates idle, absolute, and revoked session conditions without extending expiry', async () => {
  const { client, calls } = createClient([{ id: 'session-id', user_id: 'user-id' }])
  const repository = createAuthRepository(client)
  const digest = Buffer.alloc(32, 9)

  await repository.touchSession(digest)

  assert.match(calls[0].text, /revoked_at IS NULL/)
  assert.match(calls[0].text, /expires_at > request_time\.at/)
  assert.match(calls[0].text, /last_seen_at > request_time\.at - INTERVAL '30 minutes'/)
  assert.match(calls[0].text, /SET last_seen_at = request_time\.at/)
  assert.match(calls[0].text, /JOIN roles AS role ON role\.id = app_user\.role_id/)
  assert.match(calls[0].text, /role\.code AS role_code/)
  assert.match(calls[0].text, /session\.user_id = app_user\.id/)
  assert.doesNotMatch(calls[0].text.split('WHERE')[0], /expires_at/)
  assert.deepEqual(calls[0].values, [digest])
})

test('supports current and all-session revocation and password update', async () => {
  const { client, calls } = createClient([{ id: 'one' }])
  const repository = createAuthRepository(client)

  await repository.revokeSessionByDigest(Buffer.alloc(32, 1))
  await repository.revokeAllSessionsForUser('user-id')
  await repository.updatePassword({ userId: 'user-id', passwordHash: 'argon2id-hash' })

  assert.match(calls[0].text, /FROM \(SELECT clock_timestamp\(\) AS at\) AS request_time/)
  assert.match(calls[0].text, /WHERE session\.token_digest = \$1/)
  assert.match(calls[0].text, /session\.revoked_at IS NULL/)
  assert.match(calls[0].text, /session\.expires_at > request_time\.at/)
  assert.match(calls[0].text, /session\.last_seen_at > request_time\.at - INTERVAL '30 minutes'/)
  assert.match(calls[0].text, /SET revoked_at = request_time\.at/)
  assert.match(calls[1].text, /WHERE user_id = \$1\s+AND revoked_at IS NULL/)
  assert.match(calls[2].text, /password_changed_at = clock_timestamp\(\)/)
  assert.deepEqual(calls[2].values, ['argon2id-hash', 'user-id'])
})

test('lists only safe fields for active Sessions and marks the trusted current Session', async () => {
  const rows = [{
    id: 'session-id',
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    last_seen_at: new Date('2026-01-01T01:00:00.000Z'),
    expires_at: new Date('2026-01-01T08:00:00.000Z'),
    is_current: true,
    token_digest: Buffer.alloc(32),
    user_id: 'user-id',
  }]
  const { client, calls } = createClient(rows)
  const repository = createAuthRepository(client)

  assert.deepEqual(await repository.listActiveSessionsForUser({
    userId: 'user-id',
    currentSessionId: 'session-id',
  }), [{
    id: 'session-id',
    createdAt: rows[0].created_at,
    lastSeenAt: rows[0].last_seen_at,
    expiresAt: rows[0].expires_at,
    isCurrent: true,
  }])
  assert.match(calls[0].text, /session\.revoked_at IS NULL/)
  assert.match(calls[0].text, /session\.expires_at > request_time\.at/)
  assert.match(calls[0].text, /session\.last_seen_at > request_time\.at - INTERVAL '30 minutes'/)
  assert.deepEqual(calls[0].values, ['user-id', 'session-id'])
})

test('revokes only active Sessions owned by the user and excludes the current Session', async () => {
  const { client, calls } = createClient([{ id: 'other-session' }])
  const repository = createAuthRepository(client)

  await repository.revokeOtherSession({
    userId: 'user-id',
    currentSessionId: 'current-session',
    sessionId: 'other-session',
  })
  await repository.revokeOtherSessions({
    userId: 'user-id',
    currentSessionId: 'current-session',
  })

  for (const { text } of calls) {
    assert.match(text, /session\.user_id = \$1/)
    assert.match(text, /session\.id <> \$2/)
    assert.match(text, /session\.revoked_at IS NULL/)
    assert.match(text, /session\.expires_at > request_time\.at/)
    assert.match(text, /session\.last_seen_at > request_time\.at - INTERVAL '30 minutes'/)
  }
  assert.deepEqual(calls[0].values, ['user-id', 'current-session', 'other-session'])
  assert.deepEqual(calls[1].values, ['user-id', 'current-session'])
})

test('revokes and counts all unrevoked Sessions without expiry or idle-time filters', async () => {
  const { client, calls } = createClient([{ id: 'expired' }, { id: 'idle' }])
  const repository = createAuthRepository(client)

  assert.equal(await repository.revokeAllSessionsForUser('user-id'), 2)
  assert.match(calls[0].text, /WHERE user_id = \$1\s+AND revoked_at IS NULL/)
  assert.match(calls[0].text, /RETURNING id/)
  assert.doesNotMatch(calls[0].text, /expires_at|last_seen_at/)
  assert.deepEqual(calls[0].values, ['user-id'])
})
