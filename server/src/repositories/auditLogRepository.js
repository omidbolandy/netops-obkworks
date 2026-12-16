import { createDatabaseRepository } from './databaseRepository.js'

const AUDIT_LOG_FIELDS = `
  id,
  occurred_at,
  actor_user_id,
  actor_label,
  action,
  resource_type,
  resource_id,
  request_id,
  summary`

export function createAuditLogRepository(client) {
  const repository = createDatabaseRepository(client)

  async function listAuditLogs(filters) {
    const conditions = []
    const values = []

    function addCondition(column, value, operator = '=') {
      values.push(value)
      conditions.push(`${column} ${operator} $${values.length}`)
    }

    if (filters.action !== undefined) addCondition('action', filters.action)
    if (filters.actorUserId !== undefined) addCondition('actor_user_id', filters.actorUserId)
    if (filters.targetUserId !== undefined) {
      addCondition('resource_id', filters.targetUserId)
      conditions.push("resource_type = 'user'")
    }
    if (filters.from !== undefined) addCondition('occurred_at', filters.from, '>=')
    if (filters.to !== undefined) addCondition('occurred_at', filters.to, '<=')

    values.push(filters.limit + 1)
    const limitParameter = `$${values.length}`
    values.push(filters.offset)
    const offsetParameter = `$${values.length}`
    const whereClause = conditions.length > 0
      ? `WHERE ${conditions.join(' AND ')}`
      : ''

    const result = await repository.query(
      `SELECT ${AUDIT_LOG_FIELDS}
       FROM audit_logs
       ${whereClause}
       ORDER BY occurred_at DESC, id DESC
       LIMIT ${limitParameter} OFFSET ${offsetParameter}`,
      values,
    )
    return result.rows
  }

  async function findAuditLogById(auditLogId) {
    const result = await repository.query(
      `SELECT ${AUDIT_LOG_FIELDS}
       FROM audit_logs
       WHERE id = $1`,
      [auditLogId],
    )
    return result.rows[0] ?? null
  }

  return Object.freeze({ listAuditLogs, findAuditLogById })
}
