import { getDatabaseClient } from '../config/database.js'

export async function checkDatabaseConnection() {
  const sql = getDatabaseClient()
  if (!sql) return false

  await sql`SELECT 1`
  return true
}
