import { createDatabaseRepository } from './databaseRepository.js'

export function createInitialAdminBootstrapRepository(client) {
  const repository = createDatabaseRepository(client)

  async function createInitialAdmin({
    userId,
    email,
    displayName,
    passwordHash,
    auditId,
  }) {
    const result = await repository.query(
      `SELECT public.bootstrap_initial_admin($1, $2, $3, $4, $5) AS outcome`,
      [userId, email, displayName, passwordHash, auditId],
    )
    return result.rows[0]?.outcome
  }

  return Object.freeze({ createInitialAdmin })
}
