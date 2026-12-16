import assert from 'node:assert/strict'
import test from 'node:test'
import { createLoginRateLimitRepository } from '../../src/repositories/loginRateLimitRepository.js'

test('records concurrent failures with one atomic database upsert', async () => {
  const statements = []
  let failedAttempts = 0
  const client = {
    async query(text, values) {
      statements.push({ text, values })
      if (text.includes('INSERT INTO public.login_rate_limits')) {
        failedAttempts += 1
        const retryAfter = failedAttempts >= 5
          ? Math.min(30, 2 ** (failedAttempts - 5))
          : 0
        return { rows: [{ retry_after: retryAfter }] }
      }
      return { rows: [] }
    },
  }
  const repository = createLoginRateLimitRepository(client, () => {})
  const accountDigest = Buffer.alloc(32, 7)
  const keyId = Buffer.alloc(32, 8)

  await Promise.all(Array.from({ length: 20 }, () =>
    repository.recordFailure([{ keyId, digest: accountDigest }])))

  const upsert = statements.find(({ text }) =>
    text.includes('INSERT INTO public.login_rate_limits'))
  assert.ok(upsert)
  assert.match(upsert.text, /ON CONFLICT \(key_id, account_digest\) DO UPDATE/)
  assert.match(upsert.text, /current_state\.failed_attempts \+ 1/)
  assert.equal(upsert.values.length, 2)
  assert.equal(upsert.values[0], keyId)
  assert.equal(upsert.values[1], accountDigest)
  assert.equal(failedAttempts, 20)
})

test('expires the account window, returns Retry-After, and clears stored state', async () => {
  const queries = []
  const client = {
    async query(text, values) {
      queries.push({ text, values })
      if (text.includes('SELECT GREATEST') && text.includes('login_rate_limits')) {
        return { rows: [{ retry_after: 4 }] }
      }
      if (text.includes('SELECT DISTINCT key_id')) {
        return { rows: [] }
      }
      return { rows: [] }
    },
  }
  const repository = createLoginRateLimitRepository(client, () => {})
  const accountDigest = Buffer.alloc(32, 9)

  const keyId = Buffer.alloc(32, 6)
  const keys = [{ keyId, digest: accountDigest }]
  assert.equal(await repository.getRetryAfter(keys), 4)
  await repository.clear(keys)

  assert.match(queries[0].text, /window_expires_at > clock_timestamp\(\)/)
  assert.match(queries[0].text, /delay_until > clock_timestamp\(\)/)
  assert.deepEqual(queries[0].values, [keyId, accountDigest])
  assert.match(queries[1].text, /DELETE FROM public\.login_rate_limits/)
  assert.deepEqual(queries[1].values, [keyId, accountDigest])
})

test('refuses active digests from a key not in the configured overlap', async () => {
  const storedKeyId = Buffer.alloc(32, 1)
  const repository = createLoginRateLimitRepository({
    async query(text) {
      assert.match(text, /SELECT DISTINCT key_id/)
      return { rows: [{ key_id: storedKeyId }] }
    },
  }, () => {})

  await assert.rejects(
    repository.assertCompatibleKeys([Buffer.alloc(32, 2)]),
    {
      statusCode: 503,
      code: 'LOGIN_RATE_LIMIT_UNAVAILABLE',
    },
  )
})

test('prunes expired state in bounded batches while recording a failed attempt', async () => {
  const statements = []
  const client = {
    async query(text, values) {
      statements.push({ text, values })
      return { rows: [{ retry_after: 0 }] }
    },
  }
  const repository = createLoginRateLimitRepository(client, () => {})

  await repository.recordFailure([{
    keyId: Buffer.alloc(32, 5),
    digest: Buffer.alloc(32, 4),
  }])

  assert.match(statements[0].text, /^DELETE FROM public\.login_rate_limits/)
  assert.match(statements[0].text, /WHERE \(key_id, account_digest\) IN/)
  assert.match(
    statements[0].text,
    /SELECT key_id, account_digest[\s\S]*WHERE window_expires_at <= clock_timestamp\(\)/,
  )
  assert.match(statements[0].text, /ORDER BY window_expires_at, key_id, account_digest/)
  assert.match(statements[0].text, /LIMIT 1\s+FOR UPDATE SKIP LOCKED/)
  assert.doesNotMatch(statements[0].text, /\bctid\b/i)
  assert.deepEqual(statements[0].values, [])
  assert.match(statements[0].text, /WHERE window_expires_at <= clock_timestamp\(\)/)
  assert.match(statements[0].text, /LIMIT 1/)
  assert.match(statements[1].text, /window_expires_at <= EXCLUDED\.window_started_at/)
})

test('concurrent cleanup claims one distinct expired row per operation and preserves unexpired rows', async () => {
  const rows = [
    { keyId: 'expired-a', digest: 'digest-a', expiresAt: 1, locked: false },
    { keyId: 'expired-b', digest: 'digest-b', expiresAt: 2, locked: false },
    { keyId: 'active', digest: 'digest-c', expiresAt: 10, locked: false },
  ]
  const deleted = []
  const cleanupSql = []
  const client = {
    async query(text) {
      if (text.startsWith('DELETE FROM public.login_rate_limits')) {
        cleanupSql.push(text)
        const row = rows
          .filter(({ expiresAt, locked }) => expiresAt <= 5 && !locked)
          .sort((left, right) => left.expiresAt - right.expiresAt)[0]
        if (row) {
          row.locked = true
          await Promise.resolve()
          deleted.push([row.keyId, row.digest])
          rows.splice(rows.indexOf(row), 1)
        }
        return { rows: [] }
      }
      return { rows: [{ retry_after: 0 }] }
    },
  }
  const repository = createLoginRateLimitRepository(client, () => {})
  const accountDigest = { keyId: Buffer.alloc(32, 1), digest: Buffer.alloc(32, 2) }

  await Promise.all([
    repository.recordFailure([accountDigest]),
    repository.recordFailure([accountDigest]),
  ])

  assert.equal(cleanupSql.length, 2)
  assert.equal(deleted.length, 2)
  assert.equal(new Set(deleted.map(([keyId]) => keyId)).size, 2)
  assert.deepEqual(rows.map(({ keyId }) => keyId), ['active'])
  for (const statement of cleanupSql) {
    assert.match(statement, /LIMIT 1\s+FOR UPDATE SKIP LOCKED/)
    assert.doesNotMatch(statement, /\bctid\b/i)
  }
})

test('maps store errors to a generic 503 without leaking database details', async () => {
  const logged = []
  const repository = createLoginRateLimitRepository({
    async query() {
      throw new Error('sensitive database detail')
    },
  }, (entry) => logged.push(entry))

  await assert.rejects(
    repository.getRetryAfter(Buffer.alloc(32, 2)),
    (error) => {
      assert.equal(error.statusCode, 503)
      assert.equal(error.code, 'LOGIN_RATE_LIMIT_UNAVAILABLE')
      assert.equal(error.message, 'Authentication is temporarily unavailable')
      assert.doesNotMatch(error.message, /sensitive database detail/)
      return true
    },
  )
  assert.equal(logged.length, 1)
  assert.equal(logged[0].event, 'login_rate_limit_store_failed')
})
