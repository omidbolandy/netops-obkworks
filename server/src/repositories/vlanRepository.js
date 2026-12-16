import { createDatabaseRepository } from './databaseRepository.js'
import { executePaginatedList } from './paginatedList.js'

const VLAN_FIELDS = `
  vlan.id,
  vlan.site_id,
  site.code AS site_code,
  site.display_name AS site_display_name,
  site.is_active AS site_is_active,
  vlan.vlan_number,
  vlan.name,
  vlan.description,
  vlan.created_at,
  vlan.updated_at,
  COALESCE(membership_data.memberships, '[]'::jsonb) AS memberships`

const VLAN_RELATIONSHIPS = `
  FROM vlans AS vlan
  LEFT JOIN sites AS site
    ON site.id = vlan.site_id
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', membership.id,
        'membershipMode', membership.membership_mode,
        'createdAt', membership.created_at,
        'interface', CASE
          WHEN network_interface.id IS NULL THEN NULL
          ELSE jsonb_build_object(
            'id', network_interface.id,
            'name', network_interface.name,
            'vlanMode', network_interface.vlan_mode,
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
      ORDER BY network_interface.name ASC, membership.membership_mode ASC, membership.id ASC
    ) AS memberships
    FROM interface_vlan_memberships AS membership
    LEFT JOIN interfaces AS network_interface
      ON network_interface.site_id = membership.site_id
     AND network_interface.id = membership.interface_id
    LEFT JOIN devices AS device
      ON device.site_id = network_interface.site_id
     AND device.id = network_interface.device_id
    WHERE membership.site_id = vlan.site_id
      AND membership.vlan_id = vlan.id
  ) AS membership_data ON TRUE`

export function createVlanRepository(client) {
  const repository = createDatabaseRepository(client)

  async function findSiteForCreate(siteId) {
    const result = await repository.query(
      `SELECT id, is_active
       FROM sites
       WHERE id = $1
       FOR UPDATE`,
      [siteId],
    )
    return result.rows[0] ?? null
  }

  async function createVlan({ id, siteId, vlanNumber, name, description }) {
    const result = await repository.query(
      `INSERT INTO vlans (id, site_id, vlan_number, name, description)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ON CONSTRAINT uq_vlans_site_number DO NOTHING
       RETURNING id`,
      [id, siteId, vlanNumber, name, description],
    )
    return result.rows[0] ?? null
  }

  async function findVlanForUpdate(vlanId) {
    const result = await repository.query(
      `SELECT id
       FROM vlans
       WHERE id = $1
       FOR UPDATE`,
      [vlanId],
    )
    return result.rows[0] ?? null
  }

  async function updateVlan(vlanId, updates) {
    const columns = Object.freeze({ name: 'name', description: 'description' })
    const entries = Object.entries(updates)
    const assignments = entries.map(([field], index) => `${columns[field]} = $${index + 1}`)
    const differences = entries.map(([field], index) =>
      `${columns[field]} IS DISTINCT FROM $${index + 1}`)
    const vlanIdParameter = entries.length + 1
    const result = await repository.query(
      `UPDATE vlans
       SET ${assignments.join(', ')}, updated_at = CURRENT_TIMESTAMP
       WHERE id = $${vlanIdParameter}
         AND (${differences.join(' OR ')})
       RETURNING id`,
      [...entries.map(([, value]) => value), vlanId],
    )
    return result.rows[0] ?? null
  }

  async function listVlans() {
    const result = await repository.query(
      `SELECT ${VLAN_FIELDS}
       ${VLAN_RELATIONSHIPS}
       ORDER BY site.code ASC, vlan.vlan_number ASC, vlan.id ASC`,
    )
    return result.rows
  }

  async function listVlansPage(options) {
    return executePaginatedList(repository, {
      fields: VLAN_FIELDS,
      from: `${VLAN_RELATIONSHIPS}`,
      orderBy: `site.code ASC, vlan.vlan_number ASC, vlan.id ASC`,
      searchExpressions: [
        'site.code ILIKE $1',
        'site.display_name ILIKE $1',
        'vlan.vlan_number::text ILIKE $1',
        'vlan.name ILIKE $1',
        'vlan.description ILIKE $1',
      ],
      siteFilter: 'vlan.site_id = $siteId',
      options,
    })
  }

  async function findVlanById(vlanId) {
    const result = await repository.query(
      `SELECT ${VLAN_FIELDS}
       ${VLAN_RELATIONSHIPS}
       WHERE vlan.id = $1`,
      [vlanId],
    )
    return result.rows[0] ?? null
  }

  return Object.freeze({
    listVlans,
    listVlansPage,
    findVlanById,
    findSiteForCreate,
    createVlan,
    findVlanForUpdate,
    updateVlan,
  })
}
