import { createDatabaseRepository } from './databaseRepository.js'

const SAFE_USER_FIELDS = `
  app_user.id,
  app_user.email,
  app_user.display_name,
  role.code AS role_code,
  app_user.created_at,
  app_user.updated_at`

export function createUserManagementRepository(client) {
  const repository = createDatabaseRepository(client)

  async function listUsers({ limit, offset }) {
    const result = await repository.query(
      `SELECT ${SAFE_USER_FIELDS}
       FROM users AS app_user
       JOIN roles AS role ON role.id = app_user.role_id
       ORDER BY lower(btrim(app_user.email)) ASC, app_user.id ASC
       LIMIT $1 OFFSET $2`,
      [limit + 1, offset],
    )
    return result.rows
  }

  async function findUserById(userId) {
    const result = await repository.query(
      `SELECT ${SAFE_USER_FIELDS}
       FROM users AS app_user
       JOIN roles AS role ON role.id = app_user.role_id
       WHERE app_user.id = $1`,
      [userId],
    )
    return result.rows[0] ?? null
  }

  async function emailExists(email) {
    const result = await repository.query(
      'SELECT 1 FROM users WHERE lower(btrim(email)) = $1 LIMIT 1',
      [email],
    )
    return result.rows.length > 0
  }

  async function findRoleByCode(code) {
    const result = await repository.query(
      'SELECT id, code FROM roles WHERE code = $1',
      [code],
    )
    return result.rows[0] ?? null
  }

  async function createUser({ id, email, displayName, roleId }) {
    await repository.query(
      `INSERT INTO users (id, email, display_name, role_id)
       VALUES ($1, $2, $3, $4)`,
      [id, email, displayName, roleId],
    )
  }

  async function createCredential({ userId, passwordHash }) {
    await repository.query(
      `INSERT INTO user_credentials (user_id, password_hash, status, password_changed_at)
       VALUES ($1, $2, 'active', clock_timestamp())`,
      [userId, passwordHash],
    )
  }

  async function updateDisplayName(userId, displayName) {
    const result = await repository.query(
      `UPDATE users
       SET display_name = $1, updated_at = clock_timestamp()
       WHERE id = $2
       RETURNING id`,
      [displayName, userId],
    )
    return result.rows.length === 1
  }

  async function findRoleForUser(userId) {
    const result = await repository.query(
      `SELECT app_user.id, role.code AS role_code
       FROM users AS app_user
       JOIN roles AS role ON role.id = app_user.role_id
       WHERE app_user.id = $1`,
      [userId],
    )
    return result.rows[0] ?? null
  }

  async function countAdmins() {
    const result = await repository.query(
      `SELECT count(*)::integer AS admin_count
       FROM users AS app_user
       JOIN roles AS role ON role.id = app_user.role_id
       WHERE role.code = 'admin'`,
    )
    return result.rows[0]?.admin_count ?? 0
  }

  async function updateRole(userId, roleId) {
    const result = await repository.query(
      `UPDATE users
       SET role_id = $1, updated_at = clock_timestamp()
       WHERE id = $2
       RETURNING id`,
      [roleId, userId],
    )
    return result.rows.length === 1
  }

  return Object.freeze({
    listUsers,
    findUserById,
    emailExists,
    findRoleByCode,
    createUser,
    createCredential,
    updateDisplayName,
    findRoleForUser,
    countAdmins,
    updateRole,
  })
}
