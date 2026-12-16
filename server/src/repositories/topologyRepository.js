import { createDatabaseRepository } from './databaseRepository.js'

const SITE_FIELDS = `
  site.id,
  site.code,
  site.display_name,
  site.is_active`

const DEVICE_FIELDS = `
  device.id,
  device.site_id,
  site.code AS site_code,
  site.display_name AS site_display_name,
  site.is_active AS site_is_active,
  device.device_type_id,
  device_type.code AS device_type_code,
  device_type.display_name AS device_type_display_name,
  device.name,
  device.status`

const INTERFACE_FIELDS = `
  network_interface.id,
  network_interface.site_id,
  network_interface.device_id,
  network_interface.name,
  network_interface.administrative_status,
  network_interface.vlan_mode,
  network_interface.mac_address,
  network_interface.description`

export function createTopologyRepository(client) {
  const repository = createDatabaseRepository(client)

  async function listTopology(siteId = null) {
    const siteResult = await repository.query(`
      SELECT ${SITE_FIELDS}
      FROM sites AS site
      ORDER BY site.code ASC, site.id ASC
    `, [])

    const deviceResult = await repository.query(`
      SELECT ${DEVICE_FIELDS}
      FROM devices AS device
      JOIN sites AS site ON site.id = device.site_id
      JOIN device_types AS device_type ON device_type.id = device.device_type_id
      ORDER BY site.code ASC, device.name ASC, device.id ASC
    `, [])

    const interfaceResult = await repository.query(`
      SELECT ${INTERFACE_FIELDS}
      FROM interfaces AS network_interface
      JOIN devices AS device
        ON device.site_id = network_interface.site_id
       AND device.id = network_interface.device_id
      JOIN sites AS site ON site.id = network_interface.site_id
      ORDER BY site.code ASC, device.name ASC, network_interface.name ASC, network_interface.id ASC
    `, [])

    const edgeWhere = siteId
      ? `AND EXISTS (
          SELECT 1
          FROM connection_endpoints AS selected_endpoint
          JOIN interfaces AS selected_interface
            ON selected_interface.id = selected_endpoint.interface_id
          WHERE selected_endpoint.connection_id = connection.id
            AND selected_interface.site_id = $1
        )`
      : ''
    const edgeResult = await repository.query(`
      SELECT
        connection.id AS connection_id,
        connection.created_at,
        connection.description,
        connection.verification_status,
        endpoint.endpoint_role,
        network_interface.id AS interface_id,
        network_interface.name AS interface_name,
        network_interface.administrative_status,
        network_interface.vlan_mode,
        network_interface.mac_address,
        network_interface.description AS interface_description,
        device.id AS device_id,
        device.name AS device_name,
        device.status AS device_status,
        site.id AS site_id,
        site.code AS site_code,
        site.display_name AS site_display_name
      FROM connections AS connection
      JOIN connection_endpoints AS endpoint
        ON endpoint.connection_id = connection.id
      JOIN interfaces AS network_interface
        ON network_interface.id = endpoint.interface_id
      JOIN devices AS device
        ON device.site_id = network_interface.site_id
       AND device.id = network_interface.device_id
      JOIN sites AS site ON site.id = network_interface.site_id
      WHERE connection.connection_type = 'physical'
        AND connection.ended_at IS NULL
        ${edgeWhere}
      ORDER BY connection.id ASC, endpoint.endpoint_role ASC
    `, siteId ? [siteId] : [])

    return {
      sites: siteResult.rows,
      devices: deviceResult.rows,
      interfaces: interfaceResult.rows,
      edgeRows: edgeResult.rows,
    }
  }

  return Object.freeze({ listTopology })
}
