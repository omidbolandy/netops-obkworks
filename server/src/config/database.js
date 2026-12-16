import { neon } from '@neondatabase/serverless'
import { config } from './env.js'

let sql

export function getDatabaseClient() {
  if (
    process.env.OBK_NETOPS_TEST_MODE === '1'
    || (process.env.NODE_TEST_CONTEXT && process.env.NODE_TEST_CONTEXT.length > 0)
  ) {
    return null
  }

  if (!config.databaseUrl) return null
  sql ??= neon(config.databaseUrl)
  return sql
}
