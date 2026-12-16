import { createDatabaseRepository } from './databaseRepository.js'
import { executePaginatedList } from './paginatedList.js'

const INTERFACE_IP_ASSIGNMENT_FIELDS = `
  assignment.id,
  assignment.site_id,
  site.code AS site_code,
  site.display_name AS site_display_name,
  site.is_active AS site_is_active,
  assignment.interface_id,
  network_interface.name AS interface_name,
  network_interface.administrative_status AS interface_administrative_status,
  device.id AS device_id,
  device.name AS device_name,
  device.hostname AS device_hostname,
  device.status AS device_status,
  assignment.ip_address_id,
  ip_address.address AS ip_address_address,
  ip_address.description AS ip_address_description,
  network_prefix.id AS prefix_id,
  network_prefix.prefix AS prefix_value,
  assignment.assigned_at,
  assignment.released_at`

const INTERFACE_IP_ASSIGNMENT_RELATIONSHIPS = `
  FROM interface_ip_assignments AS assignment
  JOIN sites AS site ON site.id = assignment.site_id
  JOIN interfaces AS network_interface ON network_interface.id = assignment.interface_id
  JOIN devices AS device ON device.id = network_interface.device_id AND device.site_id = network_interface.site_id
  JOIN ip_addresses AS ip_address ON ip_address.id = assignment.ip_address_id AND ip_address.site_id = assignment.site_id
  JOIN network_prefixes AS network_prefix ON network_prefix.id = ip_address.prefix_id AND network_prefix.site_id = ip_address.site_id`

export function createInterfaceIpAssignmentRepository(client) {
  const repository = createDatabaseRepository(client)

  async function listInterfaceIpAssignments() {
    const result = await repository.query(
      `SELECT ${INTERFACE_IP_ASSIGNMENT_FIELDS}
       ${INTERFACE_IP_ASSIGNMENT_RELATIONSHIPS}
       ORDER BY site.code ASC, assignment.assigned_at ASC, assignment.id ASC`,
    )
    return result.rows
  }

  async function listInterfaceIpAssignmentsPage(options) {
    return executePaginatedList(repository, {
      fields: INTERFACE_IP_ASSIGNMENT_FIELDS,
      from: `${INTERFACE_IP_ASSIGNMENT_RELATIONSHIPS}`,
      orderBy: `site.code ASC, assignment.assigned_at ASC, assignment.id ASC`,
      searchExpressions: [
        'site.code ILIKE $1',
        'site.display_name ILIKE $1',
        'network_interface.name ILIKE $1',
        'device.name ILIKE $1',
        'device.hostname ILIKE $1',
        'ip_address.address::text ILIKE $1',
        'ip_address.description ILIKE $1',
      ],
      siteFilter: `network_interface.site_id = $siteId
        AND ip_address.site_id = $siteId
        AND network_prefix.site_id = $siteId`,
      options,
    })
  }

  async function findInterfaceIpAssignmentByIdWithDetails(assignmentId) {
    const result = await repository.query(
      `SELECT ${INTERFACE_IP_ASSIGNMENT_FIELDS}
       ${INTERFACE_IP_ASSIGNMENT_RELATIONSHIPS}
       WHERE assignment.id = $1`,
      [assignmentId],
    )
    return result.rows[0] ?? null
  }

  async function findInterfaceForAssignment(interfaceId) {
    const result = await repository.query(
      `SELECT i.id, i.site_id, s.is_active AS site_is_active, d.status AS device_status
       FROM interfaces i
       JOIN sites s ON s.id = i.site_id
       JOIN devices d ON d.id = i.device_id AND d.site_id = i.site_id
       WHERE i.id = $1
       FOR UPDATE OF i, d, s`,
      [interfaceId],
    )
    return result.rows[0] ?? null
  }

  async function findIpAddressForAssignment(ipAddressId) {
    const result = await repository.query(
      `SELECT ip.id, ip.site_id, p.id AS prefix_id, p.retired_at AS prefix_retired_at, s.is_active AS site_is_active
       FROM ip_addresses ip
       JOIN network_prefixes p ON p.id = ip.prefix_id AND p.site_id = ip.site_id
       JOIN sites s ON s.id = ip.site_id
       WHERE ip.id = $1
       FOR UPDATE OF ip, p, s`,
      [ipAddressId],
    )
    return result.rows[0] ?? null
  }

  async function findExistingActiveAssignment(siteId, ipAddressId) {
    const result = await repository.query(
      `SELECT id
       FROM interface_ip_assignments
       WHERE site_id = $1 AND ip_address_id = $2 AND released_at IS NULL
       FOR UPDATE`,
      [siteId, ipAddressId],
    )
    return result.rows[0] ?? null
  }

  async function createInterfaceIpAssignment({ id, siteId, interfaceId, ipAddressId }) {
    const result = await repository.query(
      `INSERT INTO interface_ip_assignments (id, site_id, interface_id, ip_address_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [id, siteId, interfaceId, ipAddressId],
    )
    return result.rows[0] ?? null
  }

  async function findInterfaceIpAssignmentById(assignmentId) {
    const result = await repository.query(
      `SELECT id, site_id, interface_id, ip_address_id, assigned_at, released_at
       FROM interface_ip_assignments
       WHERE id = $1
       FOR UPDATE`,
      [assignmentId],
    )
    return result.rows[0] ?? null
  }

  async function releaseInterfaceIpAssignment(assignmentId) {
    const result = await repository.query(
      `UPDATE interface_ip_assignments
       SET released_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND released_at IS NULL
       RETURNING id`,
      [assignmentId],
    )
    return result.rows[0] ?? null
  }

  return Object.freeze({
    findInterfaceForAssignment,
    findIpAddressForAssignment,
    findExistingActiveAssignment,
    createInterfaceIpAssignment,
    listInterfaceIpAssignments,
    listInterfaceIpAssignmentsPage,
    findInterfaceIpAssignmentByIdWithDetails,
    findInterfaceIpAssignmentById,
    releaseInterfaceIpAssignment,
  })
}
