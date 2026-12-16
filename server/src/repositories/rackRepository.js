import { createDatabaseRepository } from './databaseRepository.js'
import { executePaginatedList } from './paginatedList.js'

const RACK_FIELDS = `
  rack.id,
  rack.site_id,
  site.code AS site_code,
  site.display_name AS site_display_name,
  site.is_active AS site_is_active,
  rack.code,
  rack.name,
  rack.capacity_units,
  rack.location,
  rack.created_at,
  rack.updated_at`

const RACK_SITE_RELATIONSHIP = `
  FROM racks AS rack
  JOIN sites AS site ON site.id = rack.site_id`

export function createRackRepository(client) {
  const repository = createDatabaseRepository(client)

  async function listRacks() {
    const result = await repository.query(
      `SELECT ${RACK_FIELDS}
       ${RACK_SITE_RELATIONSHIP}
       ORDER BY site.code ASC, rack.code ASC, rack.id ASC`,
    )
    return result.rows
  }

  async function listRacksPage(options) {
    return executePaginatedList(repository, {
      fields: RACK_FIELDS,
      from: `${RACK_SITE_RELATIONSHIP}`,
      orderBy: `site.code ASC, rack.code ASC, rack.id ASC`,
      searchExpressions: [
        'site.code ILIKE $1',
        'site.display_name ILIKE $1',
        'rack.code ILIKE $1',
        'rack.name ILIKE $1',
        'rack.location ILIKE $1',
      ],
      siteFilter: 'rack.site_id = $siteId',
      options,
    })
  }

  async function findRackById(rackId) {
    const result = await repository.query(
      `SELECT ${RACK_FIELDS}
       ${RACK_SITE_RELATIONSHIP}
       WHERE rack.id = $1`,
      [rackId],
    )
    return result.rows[0] ?? null
  }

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

  async function createRack({ id, siteId, code, name, capacityUnits, location }) {
    const result = await repository.query(
      `INSERT INTO racks (id, site_id, code, name, capacity_units, location)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [id, siteId, code, name, capacityUnits, location],
    )
    return result.rows[0] ?? null
  }

  async function findRackForUpdate(rackId) {
    const result = await repository.query(
      `SELECT rack.id, rack.site_id, rack.code, rack.name,
              rack.capacity_units, rack.location, site.is_active AS site_is_active
       FROM racks AS rack
       JOIN sites AS site ON site.id = rack.site_id
       WHERE rack.id = $1
       FOR UPDATE OF rack`,
      [rackId],
    )
    return result.rows[0] ?? null
  }

  async function findMaximumPlacementEndUnit(rackId) {
    const result = await repository.query(
      `SELECT MAX(end_unit) AS maximum_end_unit
       FROM rack_placements
       WHERE rack_id = $1`,
      [rackId],
    )
    return result.rows[0]?.maximum_end_unit ?? null
  }

  async function updateRack(rackId, updates) {
    const columns = Object.freeze({
      name: 'name',
      capacityUnits: 'capacity_units',
      location: 'location',
    })
    const entries = Object.entries(updates)
    const assignments = entries.map(([field], index) =>
      `${columns[field]} = $${index + 1}`)
    const differences = entries.map(([field], index) =>
      `${columns[field]} IS DISTINCT FROM $${index + 1}`)
    const rackIdParameter = entries.length + 1
    const result = await repository.query(
      `UPDATE racks
       SET ${assignments.join(', ')}, updated_at = CURRENT_TIMESTAMP
       WHERE id = $${rackIdParameter}
         AND (${differences.join(' OR ')})
       RETURNING id`,
      [...entries.map(([, value]) => value), rackId],
    )
    return result.rows[0] ?? null
  }

  return Object.freeze({
    listRacks,
    listRacksPage,
    findRackById,
    findSiteForCreate,
    createRack,
    findRackForUpdate,
    findMaximumPlacementEndUnit,
    updateRack,
  })
}
