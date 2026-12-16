import { createDatabaseRepository } from './databaseRepository.js'
import { executePaginatedList } from './paginatedList.js'

const DEVICE_TYPE_FIELDS = `
  id,
  code,
  display_name,
  is_active,
  created_at,
  updated_at`

export function createDeviceTypeRepository(client) {
  const repository = createDatabaseRepository(client)

  async function listDeviceTypes() {
    const result = await repository.query(
      `SELECT ${DEVICE_TYPE_FIELDS}
       FROM device_types
       ORDER BY code ASC, id ASC`,
    )
    return result.rows
  }

  async function listDeviceTypesPage(options) {
    return executePaginatedList(repository, {
      fields: DEVICE_TYPE_FIELDS,
      from: `FROM device_types`,
      orderBy: `code ASC, id ASC`,
      searchExpressions: [
        'code ILIKE $1',
        'display_name ILIKE $1',
      ],
      options,
    })
  }

  async function findDeviceTypeById(deviceTypeId) {
    const result = await repository.query(
      `SELECT ${DEVICE_TYPE_FIELDS}
       FROM device_types
       WHERE id = $1`,
      [deviceTypeId],
    )
    return result.rows[0] ?? null
  }

  async function createDeviceType({ id, code, displayName }) {
    const result = await repository.query(
      `INSERT INTO device_types (id, code, display_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (code) DO NOTHING
       RETURNING ${DEVICE_TYPE_FIELDS}`,
      [id, code, displayName],
    )
    return result.rows[0] ?? null
  }

  async function updateDeviceTypeDisplayName(deviceTypeId, displayName) {
    const result = await repository.query(
      `UPDATE device_types
       SET display_name = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND display_name IS DISTINCT FROM $1
       RETURNING ${DEVICE_TYPE_FIELDS}`,
      [displayName, deviceTypeId],
    )
    return result.rows[0] ?? null
  }

  async function deactivateDeviceType(deviceTypeId) {
    const result = await repository.query(
      `UPDATE device_types
       SET is_active = false, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND is_active = true
       RETURNING ${DEVICE_TYPE_FIELDS}`,
      [deviceTypeId],
    )
    return result.rows[0] ?? null
  }

  return Object.freeze({
    listDeviceTypes,
    listDeviceTypesPage,
    findDeviceTypeById,
    createDeviceType,
    updateDeviceTypeDisplayName,
    deactivateDeviceType,
  })
}
