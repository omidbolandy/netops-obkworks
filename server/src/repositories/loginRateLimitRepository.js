import { AppError } from '../utils/AppError.js'
import { logDatabaseError } from '../utils/logger.js'

function rateLimitStoreUnavailable() {
  return new AppError('Authentication is temporarily unavailable', {
    statusCode: 503,
    code: 'LOGIN_RATE_LIMIT_UNAVAILABLE',
  })
}

export function createLoginRateLimitRepository(client, onDatabaseError = logDatabaseError) {
  if (!client || typeof client.query !== 'function') {
    throw new TypeError('A database query client is required')
  }

  async function query(text, values) {
    try {
      return await client.query(text, values)
    } catch (error) {
      try {
        onDatabaseError({ event: 'login_rate_limit_store_failed', error })
      } catch {
        // A logging failure must not make an unavailable limiter fail open.
      }
      throw rateLimitStoreUnavailable()
    }
  }

  async function assertCompatibleKeys(allowedKeyIds) {
    const result = await query(
      `SELECT DISTINCT key_id
       FROM public.login_rate_limits
       WHERE window_expires_at > clock_timestamp()`,
      [],
    )
    const allowed = new Set(allowedKeyIds.map((keyId) => keyId.toString('hex')))
    if (result.rows.some((row) => !allowed.has(Buffer.from(row.key_id).toString('hex')))) {
      throw rateLimitStoreUnavailable()
    }
  }

  async function getRetryAfter(accountDigests) {
    let maxRetryAfter = 0
    for (const { keyId, digest } of accountDigests) {
      const result = await query(
        `SELECT GREATEST(
           0,
           CEIL(EXTRACT(EPOCH FROM (delay_until - clock_timestamp())))
         )::integer AS retry_after
         FROM public.login_rate_limits
         WHERE key_id = $1
           AND account_digest = $2
           AND window_expires_at > clock_timestamp()
           AND delay_until > clock_timestamp()`,
        [keyId, digest],
      )
      maxRetryAfter = Math.max(maxRetryAfter, result.rows[0]?.retry_after ?? 0)
    }
    return maxRetryAfter
  }

  async function recordFailure(accountDigests) {
    await query(
      `DELETE FROM public.login_rate_limits
       WHERE (key_id, account_digest) IN (
         SELECT key_id, account_digest
         FROM public.login_rate_limits
         WHERE window_expires_at <= clock_timestamp()
         ORDER BY window_expires_at, key_id, account_digest
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )`,
      [],
    )
    let maxRetryAfter = 0
    for (const { keyId, digest } of accountDigests) {
      const result = await query(
        `WITH request_time AS (
           SELECT clock_timestamp() AS at
         )
         INSERT INTO public.login_rate_limits AS current_state (
           key_id,
           account_digest,
           failed_attempts,
           window_started_at,
           window_expires_at,
           delay_until
         )
         SELECT $1, $2, 1, at, at + INTERVAL '15 minutes', NULL
         FROM request_time
         ON CONFLICT (key_id, account_digest) DO UPDATE
         SET failed_attempts = CASE
               WHEN current_state.window_expires_at <= EXCLUDED.window_started_at THEN 1
               ELSE current_state.failed_attempts + 1
             END,
             window_started_at = CASE
               WHEN current_state.window_expires_at <= EXCLUDED.window_started_at
                 THEN EXCLUDED.window_started_at
               ELSE current_state.window_started_at
             END,
             window_expires_at = CASE
               WHEN current_state.window_expires_at <= EXCLUDED.window_started_at
                 THEN EXCLUDED.window_expires_at
               ELSE current_state.window_expires_at
             END,
             delay_until = CASE
               WHEN (
                 CASE
                   WHEN current_state.window_expires_at <= EXCLUDED.window_started_at THEN 1
                   ELSE current_state.failed_attempts + 1
                 END
               ) >= 5
                 THEN EXCLUDED.window_started_at + make_interval(secs => LEAST(
                   30,
                   power(2, GREATEST(
                     0,
                     CASE
                       WHEN current_state.window_expires_at <= EXCLUDED.window_started_at THEN 1
                       ELSE current_state.failed_attempts + 1
                     END - 5
                   ))::integer
                 ))
               ELSE NULL
             END
         RETURNING GREATEST(
           0,
           CEIL(EXTRACT(EPOCH FROM (delay_until - clock_timestamp())))
         )::integer AS retry_after`,
        [keyId, digest],
      )
      maxRetryAfter = Math.max(maxRetryAfter, result.rows[0]?.retry_after ?? 0)
    }
    return maxRetryAfter
  }

  async function clear(accountDigests) {
    for (const { keyId, digest } of accountDigests) {
      await query(
        `DELETE FROM public.login_rate_limits
         WHERE key_id = $1 AND account_digest = $2`,
        [keyId, digest],
      )
    }
  }

  return Object.freeze({
    assertCompatibleKeys,
    getRetryAfter,
    recordFailure,
    clear,
  })
}
