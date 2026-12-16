import { createDatabaseRepository } from './databaseRepository.js'
import { executePaginatedList } from './paginatedList.js'

const IP_ADDRESS_FIELDS = `
  ip_address.id,
  ip_address.site_id,
  site.code AS site_code,
  site.display_name AS site_display_name,
  site.is_active AS site_is_active,
  network_prefix.id AS prefix_id,
  network_prefix.prefix AS prefix_value,
  network_prefix.retired_at AS prefix_retired_at,
  ip_address.address,
  ip_address.description,
  ip_address.created_at,
  ip_address.updated_at,
  COALESCE(assignment_data.assignments, '[]'::jsonb) AS assignments`

const IP_ADDRESS_RELATIONSHIPS = `
  FROM ip_addresses AS ip_address
  LEFT JOIN sites AS site
    ON site.id = ip_address.site_id
  LEFT JOIN network_prefixes AS network_prefix
    ON network_prefix.site_id = ip_address.site_id
   AND network_prefix.id = ip_address.prefix_id
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', assignment.id,
        'assignedAt', assignment.assigned_at,
        'releasedAt', assignment.released_at,
        'interface', CASE
          WHEN network_interface.id IS NULL THEN NULL
          ELSE jsonb_build_object(
            'id', network_interface.id,
            'name', network_interface.name,
            'administrativeStatus', network_interface.administrative_status,
            'device', CASE
              WHEN device.id IS NULL THEN NULL
              ELSE jsonb_build_object(
                'id', device.id,
                'name', device.name,
                'hostname', device.hostname,
                'status', device.status
              )
            END
          )
        END
      )
      ORDER BY assignment.assigned_at ASC, assignment.id ASC
    ) AS assignments
    FROM interface_ip_assignments AS assignment
    LEFT JOIN interfaces AS network_interface
      ON network_interface.site_id = assignment.site_id
     AND network_interface.id = assignment.interface_id
    LEFT JOIN devices AS device
      ON device.site_id = network_interface.site_id
     AND device.id = network_interface.device_id
    WHERE assignment.site_id = ip_address.site_id
      AND assignment.ip_address_id = ip_address.id
  ) AS assignment_data ON TRUE`

export function createIpAddressRepository(client) {
  const repository = createDatabaseRepository(client)

  async function listIpAddresses() {
    const result = await repository.query(
      `SELECT ${IP_ADDRESS_FIELDS}
       ${IP_ADDRESS_RELATIONSHIPS}
       ORDER BY site.code ASC, ip_address.address ASC, ip_address.id ASC`,
    )
    return result.rows
  }

  async function listIpAddressesPage(options) {
    return executePaginatedList(repository, {
      fields: IP_ADDRESS_FIELDS,
      from: `${IP_ADDRESS_RELATIONSHIPS}`,
      orderBy: `site.code ASC, ip_address.address ASC, ip_address.id ASC`,
      searchExpressions: [
        'site.code ILIKE $1',
        'site.display_name ILIKE $1',
        'ip_address.address::text ILIKE $1',
        'ip_address.description ILIKE $1',
        'network_prefix.prefix::text ILIKE $1',
      ],
      siteFilter: 'network_prefix.site_id = $siteId',
      options,
    })
  }

  async function findIpAddressById(ipAddressId) {
    const result = await repository.query(
      `SELECT ${IP_ADDRESS_FIELDS}
       ${IP_ADDRESS_RELATIONSHIPS}
       WHERE ip_address.id = $1`,
      [ipAddressId],
    )
    return result.rows[0] ?? null
  }

  async function findPrefixForIpAddressCreate(prefixId) {
    const result = await repository.query(
      `SELECT p.id, p.site_id, p.prefix, p.retired_at, s.is_active AS site_is_active
       FROM network_prefixes p
       JOIN sites s ON s.id = p.site_id
       WHERE p.id = $1
       FOR UPDATE`,
      [prefixId],
    )
    return result.rows[0] ?? null
  }

  async function findIpAddressBySiteAndAddress(siteId, address) {
    const result = await repository.query(
      `SELECT id, site_id, address
       FROM ip_addresses
       WHERE site_id = $1 AND address = $2::inet`,
      [siteId, address],
    )
    return result.rows[0] ?? null
  }

  async function createIpAddress({ id, siteId, prefixId, address, description }) {
    const result = await repository.query(
      `INSERT INTO ip_addresses (id, site_id, prefix_id, address, description)
       VALUES ($1, $2, $3, $4::inet, $5)
       RETURNING id`,
      [id, siteId, prefixId, address, description],
    )
    if (!result.rows[0]) return null
    return findIpAddressById(result.rows[0].id)
  }

  async function findIpAddressForUpdate(ipAddressId) {
    const result = await repository.query(
      `SELECT id, site_id, prefix_id, address, description
       FROM ip_addresses
       WHERE id = $1
       FOR UPDATE`,
      [ipAddressId],
    )
    return result.rows[0] ?? null
  }

  async function updateIpAddressDescription(ipAddressId, description) {
    const result = await repository.query(
      `UPDATE ip_addresses
       SET description = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND description IS DISTINCT FROM $1
       RETURNING id`,
      [description, ipAddressId],
    )
    if (!result.rows[0]) return null
    return findIpAddressById(result.rows[0].id)
  }

  return Object.freeze({
    listIpAddresses,
    listIpAddressesPage,
    findIpAddressById,
    findPrefixForIpAddressCreate,
    findIpAddressBySiteAndAddress,
    createIpAddress,
    findIpAddressForUpdate,
    updateIpAddressDescription,
  })
}
