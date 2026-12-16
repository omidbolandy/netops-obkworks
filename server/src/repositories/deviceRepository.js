import { createDatabaseRepository } from './databaseRepository.js'
import { executePaginatedList } from './paginatedList.js'

const DEVICE_FIELDS = `
  device.id,
  device.site_id,
  site.code AS site_code,
  site.display_name AS site_display_name,
  site.is_active AS site_is_active,
  device.device_type_id,
  device_type.code AS device_type_code,
  device_type.display_name AS device_type_display_name,
  device_type.is_active AS device_type_is_active,
  device.name,
  device.hostname,
  device.manufacturer,
  device.model,
  device.serial_number,
  device.status,
  device.created_at,
  device.updated_at`

const DEVICE_RELATIONSHIPS = `
  FROM devices AS device
  JOIN sites AS site ON site.id = device.site_id
  JOIN device_types AS device_type ON device_type.id = device.device_type_id`

export function createDeviceRepository(client) {
  const repository = createDatabaseRepository(client)

  async function findSiteReferenceById(siteId) {
    const result = await repository.query(
      `SELECT id, is_active
       FROM sites
       WHERE id = $1`,
      [siteId],
    )
    return result.rows[0] ?? null
  }

  async function findDeviceTypeReferenceById(deviceTypeId) {
    const result = await repository.query(
      `SELECT id, is_active
       FROM device_types
       WHERE id = $1`,
      [deviceTypeId],
    )
    return result.rows[0] ?? null
  }

  async function createDevice({
    id,
    siteId,
    deviceTypeId,
    name,
    hostname,
    manufacturer,
    model,
    serialNumber,
  }) {
    const result = await repository.query(
      `INSERT INTO devices (
         id, site_id, device_type_id, name, hostname, manufacturer, model, serial_number, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')
       RETURNING id`,
      [id, siteId, deviceTypeId, name, hostname, manufacturer, model, serialNumber],
    )
    return result.rows[0] ?? null
  }

  async function updateDevice(deviceId, updates) {
    const columns = Object.freeze({
      name: 'name',
      hostname: 'hostname',
      manufacturer: 'manufacturer',
      model: 'model',
      serialNumber: 'serial_number',
    })
    const entries = Object.entries(updates)
    const assignments = entries.map(([field], index) => `${columns[field]} = $${index + 1}`)
    const differences = entries.map(([field], index) =>
      `${columns[field]} IS DISTINCT FROM $${index + 1}`)
    const deviceIdParameter = entries.length + 1
    const values = [...entries.map(([, value]) => value), deviceId]
    const result = await repository.query(
      `UPDATE devices AS device
       SET ${assignments.join(', ')}, updated_at = CURRENT_TIMESTAMP
       WHERE device.id = $${deviceIdParameter}
         AND (${differences.join(' OR ')})
       RETURNING device.id`,
      values,
    )
    return result.rows[0] ?? null
  }

  async function updateDeviceStatus(deviceId, status) {
    const result = await repository.query(
      `UPDATE devices
       SET status = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND status IS DISTINCT FROM $1
       RETURNING id`,
      [status, deviceId],
    )
    return result.rows[0] ?? null
  }

  async function listDevices() {
    const result = await repository.query(
      `SELECT ${DEVICE_FIELDS}
       ${DEVICE_RELATIONSHIPS}
       ORDER BY site.code ASC, device.name ASC, device.id ASC`,
    )
    return result.rows
  }

  async function listDevicesPage(options) {
    return executePaginatedList(repository, {
      fields: DEVICE_FIELDS,
      from: `${DEVICE_RELATIONSHIPS}`,
      orderBy: `site.code ASC, device.name ASC, device.id ASC`,
      searchExpressions: [
        'site.code ILIKE $1',
        'site.display_name ILIKE $1',
        'device_type.code ILIKE $1',
        'device_type.display_name ILIKE $1',
        'device.name ILIKE $1',
        'device.hostname ILIKE $1',
        'device.manufacturer ILIKE $1',
        'device.model ILIKE $1',
        'device.serial_number ILIKE $1',
      ],
      siteFilter: 'device.site_id = $siteId',
      options,
    })
  }

  async function findDeviceById(deviceId) {
    const result = await repository.query(
      `SELECT ${DEVICE_FIELDS}
       ${DEVICE_RELATIONSHIPS}
       WHERE device.id = $1`,
      [deviceId],
    )
    return result.rows[0] ?? null
  }

  return Object.freeze({
    listDevices,
    listDevicesPage,
    findDeviceById,
    findSiteReferenceById,
    findDeviceTypeReferenceById,
    createDevice,
    updateDevice,
    updateDeviceStatus,
  })
}
