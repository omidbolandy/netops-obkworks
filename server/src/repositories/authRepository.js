import { createDatabaseRepository } from './databaseRepository.js'

export function createAuthRepository(client) {
  const repository = createDatabaseRepository(client)

  async function findCredentialByCanonicalEmail(email) {
    const result = await repository.query(
      `SELECT u.id AS user_id, uc.password_hash, uc.status
       FROM users u
       JOIN user_credentials uc ON uc.user_id = u.id
       WHERE lower(btrim(u.email)) = $1`,
      [email],
    )
    return result.rows[0] ?? null
  }

  async function findCredentialByUserId(userId) {
    const result = await repository.query(
      `SELECT user_id, password_hash, status
       FROM user_credentials
       WHERE user_id = $1`,
      [userId],
    )
    return result.rows[0] ?? null
  }

  async function createSession({ id, userId, tokenDigest }) {
    const result = await repository.query(
      `WITH session_time AS (
         SELECT clock_timestamp() AS at
       )
       INSERT INTO user_sessions (
         id, user_id, created_at, last_seen_at, expires_at, token_digest
       )
       SELECT $1, $2, at, at, at + INTERVAL '8 hours', $3
       FROM session_time
       RETURNING id`,
      [id, userId, tokenDigest],
    )
    return result.rows[0] ?? null
  }

  async function touchSession(tokenDigest) {
    const result = await repository.query(
      `UPDATE user_sessions AS session
       SET last_seen_at = request_time.at
       FROM users AS app_user
       JOIN roles AS role ON role.id = app_user.role_id
       CROSS JOIN (SELECT clock_timestamp() AS at) AS request_time
       WHERE session.user_id = app_user.id
         AND session.token_digest = $1
         AND session.revoked_at IS NULL
         AND session.expires_at > request_time.at
         AND session.last_seen_at > request_time.at - INTERVAL '30 minutes'
       RETURNING session.id, session.user_id, role.code AS role_code`,
      [tokenDigest],
    )
    return result.rows[0] ?? null
  }

  async function revokeSessionByDigest(tokenDigest) {
    const result = await repository.query(
      `UPDATE user_sessions AS session
       SET revoked_at = request_time.at
       FROM (SELECT clock_timestamp() AS at) AS request_time
       WHERE session.token_digest = $1
         AND session.revoked_at IS NULL
         AND session.expires_at > request_time.at
         AND session.last_seen_at > request_time.at - INTERVAL '30 minutes'
       RETURNING id, user_id`,
      [tokenDigest],
    )
    return result.rows[0] ?? null
  }

  async function revokeAllSessionsForUser(userId) {
    const result = await repository.query(
      `UPDATE user_sessions
       SET revoked_at = clock_timestamp()
       WHERE user_id = $1
         AND revoked_at IS NULL
       RETURNING id`,
      [userId],
    )
    return result.rows.length
  }

  async function listActiveSessionsForUser({ userId, currentSessionId }) {
    const result = await repository.query(
      `WITH request_time AS (
         SELECT clock_timestamp() AS at
       )
       SELECT session.id, session.created_at, session.last_seen_at, session.expires_at,
         session.id = $2 AS is_current
       FROM user_sessions AS session
       CROSS JOIN request_time
       WHERE session.user_id = $1
         AND session.revoked_at IS NULL
         AND session.expires_at > request_time.at
         AND session.last_seen_at > request_time.at - INTERVAL '30 minutes'
       ORDER BY is_current DESC, session.created_at DESC, session.id ASC`,
      [userId, currentSessionId],
    )
    return result.rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
      expiresAt: row.expires_at,
      isCurrent: row.is_current,
    }))
  }

  async function revokeOtherSession({ userId, currentSessionId, sessionId }) {
    const result = await repository.query(
      `UPDATE user_sessions AS session
       SET revoked_at = request_time.at
       FROM (SELECT clock_timestamp() AS at) AS request_time
       WHERE session.id = $3
         AND session.user_id = $1
         AND session.id <> $2
         AND session.revoked_at IS NULL
         AND session.expires_at > request_time.at
         AND session.last_seen_at > request_time.at - INTERVAL '30 minutes'
       RETURNING session.id`,
      [userId, currentSessionId, sessionId],
    )
    return result.rows[0] ?? null
  }

  async function revokeOtherSessions({ userId, currentSessionId }) {
    const result = await repository.query(
      `UPDATE user_sessions AS session
       SET revoked_at = request_time.at
       FROM (SELECT clock_timestamp() AS at) AS request_time
       WHERE session.user_id = $1
         AND session.id <> $2
         AND session.revoked_at IS NULL
         AND session.expires_at > request_time.at
         AND session.last_seen_at > request_time.at - INTERVAL '30 minutes'
       RETURNING session.id`,
      [userId, currentSessionId],
    )
    return result.rows.length
  }

  async function updatePassword({ userId, passwordHash }) {
    const result = await repository.query(
      `UPDATE user_credentials
       SET password_hash = $1,
           updated_at = clock_timestamp(),
           password_changed_at = clock_timestamp()
       WHERE user_id = $2
       RETURNING user_id`,
      [passwordHash, userId],
    )
    return result.rows.length === 1
  }

  return Object.freeze({
    findCredentialByCanonicalEmail,
    findCredentialByUserId,
    createSession,
    touchSession,
    revokeSessionByDigest,
    revokeAllSessionsForUser,
    listActiveSessionsForUser,
    revokeOtherSession,
    revokeOtherSessions,
    updatePassword,
  })
}
