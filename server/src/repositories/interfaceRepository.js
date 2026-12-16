import { createDatabaseRepository } from './databaseRepository.js'
import { executePaginatedList } from './paginatedList.js'

const INTERFACE_FIELDS = `
  network_interface.id,
  network_interface.site_id,
  site.code AS site_code,
  site.display_name AS site_display_name,
  device.id AS device_id,
  device.name AS device_name,
  device.hostname AS device_hostname,
  device.status AS device_status,
  network_interface.name,
  network_interface.administrative_status,
  network_interface.vlan_mode,
  network_interface.mac_address,
  network_interface.description,
  network_interface.created_at,
  network_interface.updated_at`

const INTERFACE_RELATIONSHIPS = `
  FROM interfaces AS network_interface
  JOIN devices AS device
    ON device.site_id = network_interface.site_id
   AND device.id = network_interface.device_id
  JOIN sites AS site ON site.id = network_interface.site_id`

export function createInterfaceRepository(client) {
  const repository = createDatabaseRepository(client)

  async function findDeviceForCreate(deviceId) {
    const result = await repository.query(
      `SELECT device.id, device.site_id, device.status, site.is_active AS site_is_active
       FROM devices AS device
       JOIN sites AS site ON site.id = device.site_id
       WHERE device.id = $1
       FOR UPDATE OF device, site`,
      [deviceId],
    )
    return result.rows[0] ?? null
  }

  async function createInterface({
    id,
    siteId,
    deviceId,
    name,
    vlanMode,
    macAddress,
    description,
  }) {
    const result = await repository.query(
      `INSERT INTO interfaces (
         id, site_id, device_id, name, administrative_status, vlan_mode, mac_address, description
       ) VALUES ($1, $2, $3, $4, 'enabled', $5, $6, $7)
       RETURNING id`,
      [id, siteId, deviceId, name, vlanMode, macAddress, description],
    )
    return result.rows[0] ?? null
  }

  async function updateInterface(interfaceId, updates) {
    const columns = Object.freeze({
      name: 'name',
      administrativeStatus: 'administrative_status',
      vlanMode: 'vlan_mode',
      macAddress: 'mac_address',
      description: 'description',
    })
    const entries = Object.entries(updates)
    const assignments = entries.map(([field], index) => `${columns[field]} = $${index + 1}`)
    const differences = entries.map(([field], index) =>
      `${columns[field]} IS DISTINCT FROM $${index + 1}`)
    const interfaceIdParameter = entries.length + 1
    const result = await repository.query(
      `UPDATE interfaces AS network_interface
       SET ${assignments.join(', ')}, updated_at = CURRENT_TIMESTAMP
       WHERE network_interface.id = $${interfaceIdParameter}
         AND (${differences.join(' OR ')})
       RETURNING network_interface.id`,
      [...entries.map(([, value]) => value), interfaceId],
    )
    return result.rows[0] ?? null
  }

  async function listInterfaces() {
    const result = await repository.query(
      `SELECT ${INTERFACE_FIELDS}
       ${INTERFACE_RELATIONSHIPS}
       ORDER BY site.code ASC, device.name ASC, network_interface.name ASC, network_interface.id ASC`,
    )
    return result.rows
  }

  async function listInterfacesPage(options) {
    return executePaginatedList(repository, {
      fields: INTERFACE_FIELDS,
      from: `${INTERFACE_RELATIONSHIPS}`,
      orderBy: `site.code ASC, device.name ASC, network_interface.name ASC, network_interface.id ASC`,
      searchExpressions: [
        'site.code ILIKE $1',
        'site.display_name ILIKE $1',
        'device.name ILIKE $1',
        'device.hostname ILIKE $1',
        'network_interface.name ILIKE $1',
        'network_interface.mac_address::text ILIKE $1',
        'network_interface.description ILIKE $1',
      ],
      siteFilter: 'device.site_id = $siteId',
      options,
    })
  }

  async function findInterfaceById(interfaceId) {
    const result = await repository.query(
      `SELECT ${INTERFACE_FIELDS}
       ${INTERFACE_RELATIONSHIPS}
       WHERE network_interface.id = $1`,
      [interfaceId],
    )
    return result.rows[0] ?? null
  }

  return Object.freeze({
    listInterfaces,
    listInterfacesPage,
    findInterfaceById,
    findDeviceForCreate,
    createInterface,
    updateInterface,
  })
}
