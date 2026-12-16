import { createDatabaseRepository } from './databaseRepository.js'
import { executePaginatedList } from './paginatedList.js'

const MEMBERSHIP_FIELDS = `
  membership.id,
  membership.site_id,
  site.code AS site_code,
  site.display_name AS site_display_name,
  site.is_active AS site_is_active,
  network_interface.id AS interface_id,
  network_interface.name AS interface_name,
  network_interface.vlan_mode AS interface_vlan_mode,
  device.id AS device_id,
  device.name AS device_name,
  device.hostname AS device_hostname,
  device.status AS device_status,
  vlan.id AS vlan_id,
  vlan.vlan_number,
  vlan.name AS vlan_name,
  vlan.description AS vlan_description,
  membership.membership_mode,
  membership.created_at`

const MEMBERSHIP_RELATIONSHIPS = `
  FROM interface_vlan_memberships AS membership
  LEFT JOIN sites AS site
    ON site.id = membership.site_id
  LEFT JOIN interfaces AS network_interface
    ON network_interface.site_id = membership.site_id
   AND network_interface.id = membership.interface_id
  LEFT JOIN devices AS device
    ON device.site_id = network_interface.site_id
   AND device.id = network_interface.device_id
  LEFT JOIN vlans AS vlan
    ON vlan.site_id = membership.site_id
   AND vlan.id = membership.vlan_id`

export function createInterfaceVlanMembershipRepository(client) {
  const repository = createDatabaseRepository(client)

  async function findInterfaceForCreate(interfaceId) {
    const result = await repository.query(
      `SELECT network_interface.id,
              network_interface.site_id,
              network_interface.vlan_mode,
              site.is_active AS site_is_active,
              device.status AS device_status
       FROM interfaces AS network_interface
       JOIN sites AS site
         ON site.id = network_interface.site_id
       JOIN devices AS device
         ON device.site_id = network_interface.site_id
        AND device.id = network_interface.device_id
       WHERE network_interface.id = $1
       FOR UPDATE OF site, device, network_interface`,
      [interfaceId],
    )
    return result.rows[0] ?? null
  }

  async function findVlanForCreate(siteId, vlanId) {
    const result = await repository.query(
      `SELECT id
       FROM vlans
       WHERE site_id = $1 AND id = $2
       FOR UPDATE`,
      [siteId, vlanId],
    )
    return result.rows[0] ?? null
  }

  async function createInterfaceVlanMembership({
    id,
    siteId,
    interfaceId,
    vlanId,
    membershipMode,
  }) {
    const result = await repository.query(
      `INSERT INTO interface_vlan_memberships (
         id, site_id, interface_id, vlan_id, membership_mode
       ) VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [id, siteId, interfaceId, vlanId, membershipMode],
    )
    return result.rows[0] ?? null
  }

  async function findInterfaceVlanMembershipForUpdate(membershipId) {
    const result = await repository.query(
      `SELECT id, membership_mode
       FROM interface_vlan_memberships
       WHERE id = $1
       FOR UPDATE`,
      [membershipId],
    )
    return result.rows[0] ?? null
  }

  async function updateInterfaceVlanMembershipMode(membershipId, membershipMode) {
    const result = await repository.query(
      `UPDATE interface_vlan_memberships
       SET membership_mode = $1
       WHERE id = $2 AND membership_mode IS DISTINCT FROM $1
       RETURNING id`,
      [membershipMode, membershipId],
    )
    return result.rows[0] ?? null
  }

  async function removeInterfaceVlanMembership(membershipId) {
    const result = await repository.query(
      `DELETE FROM interface_vlan_memberships
       WHERE id = $1
       RETURNING id`,
      [membershipId],
    )
    return result.rows[0] ?? null
  }

  async function listInterfaceVlanMemberships() {
    const result = await repository.query(
      `SELECT ${MEMBERSHIP_FIELDS}
       ${MEMBERSHIP_RELATIONSHIPS}
       ORDER BY site.code ASC, network_interface.name ASC, vlan.vlan_number ASC, membership.membership_mode ASC, membership.id ASC`,
    )
    return result.rows
  }

  async function listInterfaceVlanMembershipsPage(options) {
    return executePaginatedList(repository, {
      fields: MEMBERSHIP_FIELDS,
      from: `${MEMBERSHIP_RELATIONSHIPS}`,
      orderBy: `site.code ASC, network_interface.name ASC, vlan.vlan_number ASC, membership.membership_mode ASC, membership.id ASC`,
      searchExpressions: [
        'site.code ILIKE $1',
        'site.display_name ILIKE $1',
        'network_interface.name ILIKE $1',
        'device.name ILIKE $1',
        'device.hostname ILIKE $1',
        'vlan.vlan_number::text ILIKE $1',
        'vlan.name ILIKE $1',
        'vlan.description ILIKE $1',
      ],
      siteFilter: 'device.site_id = $siteId',
      options,
    })
  }

  async function findInterfaceVlanMembershipById(membershipId) {
    const result = await repository.query(
      `SELECT ${MEMBERSHIP_FIELDS}
       ${MEMBERSHIP_RELATIONSHIPS}
       WHERE membership.id = $1`,
      [membershipId],
    )
    return result.rows[0] ?? null
  }

  return Object.freeze({
    listInterfaceVlanMemberships,
    listInterfaceVlanMembershipsPage,
    findInterfaceVlanMembershipById,
    findInterfaceForCreate,
    findVlanForCreate,
    createInterfaceVlanMembership,
    findInterfaceVlanMembershipForUpdate,
    updateInterfaceVlanMembershipMode,
    removeInterfaceVlanMembership,
  })
}
