import { createDatabaseRepository } from './databaseRepository.js'
import { executePaginatedList } from './paginatedList.js'

const RACK_PLACEMENT_FIELDS = `
  placement.id,
  placement.site_id,
  site.code AS site_code,
  site.display_name AS site_display_name,
  site.is_active AS site_is_active,
  rack.id AS rack_id,
  rack.code AS rack_code,
  rack.name AS rack_name,
  rack.capacity_units AS rack_capacity_units,
  device.id AS device_id,
  device.name AS device_name,
  device.hostname AS device_hostname,
  device.status AS device_status,
  placement.start_unit,
  placement.end_unit,
  placement.occupied_from,
  placement.occupied_to,
  placement.created_at`

const RACK_PLACEMENT_RELATIONSHIPS = `
  FROM rack_placements AS placement
  LEFT JOIN sites AS site ON site.id = placement.site_id
  LEFT JOIN racks AS rack
    ON rack.site_id = placement.site_id
   AND rack.id = placement.rack_id
  LEFT JOIN devices AS device
    ON device.site_id = placement.site_id
   AND device.id = placement.device_id`

export function createRackPlacementRepository(client) {
  const repository = createDatabaseRepository(client)

  async function listRackPlacements() {
    const result = await repository.query(
      `SELECT ${RACK_PLACEMENT_FIELDS}
       ${RACK_PLACEMENT_RELATIONSHIPS}
       ORDER BY site.code ASC, rack.code ASC, device.name ASC, placement.start_unit ASC, placement.occupied_from ASC, placement.id ASC`,
    )
    return result.rows
  }

  async function listRackPlacementsPage(options) {
    return executePaginatedList(repository, {
      fields: RACK_PLACEMENT_FIELDS,
      from: `${RACK_PLACEMENT_RELATIONSHIPS}`,
      orderBy: `site.code ASC, rack.code ASC, device.name ASC, placement.start_unit ASC, placement.occupied_from ASC, placement.id ASC`,
      searchExpressions: [
        'site.code ILIKE $1',
        'site.display_name ILIKE $1',
        'rack.code ILIKE $1',
        'rack.name ILIKE $1',
        'device.name ILIKE $1',
        'device.hostname ILIKE $1',
      ],
      siteFilter: 'rack.site_id = $siteId AND device.site_id = $siteId',
      options,
    })
  }

  async function findRackPlacementById(rackPlacementId) {
    const result = await repository.query(
      `SELECT ${RACK_PLACEMENT_FIELDS}
       ${RACK_PLACEMENT_RELATIONSHIPS}
       WHERE placement.id = $1`,
      [rackPlacementId],
    )
    return result.rows[0] ?? null
  }

  async function findSiteForRackCreate(rackId) {
    const result = await repository.query(
      `SELECT site.id, site.is_active
       FROM sites AS site
       JOIN racks AS rack ON rack.site_id = site.id
       WHERE rack.id = $1
       FOR UPDATE OF site`,
      [rackId],
    )
    return result.rows[0] ?? null
  }

  async function findDeviceForCreate(deviceId) {
    const result = await repository.query(
      `SELECT id, site_id, status
       FROM devices
       WHERE id = $1
       FOR UPDATE`,
      [deviceId],
    )
    return result.rows[0] ?? null
  }

  async function findOverlappingRackPlacement(rackId, startUnit, endUnit, occupiedFrom) {
    const result = await repository.query(
      `SELECT id
       FROM rack_placements
       WHERE rack_id = $1
         AND start_unit <= $3
         AND end_unit >= $2
         AND (occupied_to IS NULL OR occupied_to > $4)
       LIMIT 1`,
      [rackId, startUnit, endUnit, occupiedFrom],
    )
    return result.rows[0] ?? null
  }

  async function findOverlappingDevicePlacement(deviceId, occupiedFrom) {
    const result = await repository.query(
      `SELECT id
       FROM rack_placements
       WHERE device_id = $1
         AND (occupied_to IS NULL OR occupied_to > $2)
       LIMIT 1`,
      [deviceId, occupiedFrom],
    )
    return result.rows[0] ?? null
  }

  async function createRackPlacement({
    id,
    siteId,
    rackId,
    deviceId,
    startUnit,
    endUnit,
    occupiedFrom,
  }) {
    const result = await repository.query(
      `INSERT INTO rack_placements (
         id, site_id, rack_id, device_id, start_unit, end_unit, occupied_from
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [id, siteId, rackId, deviceId, startUnit, endUnit, occupiedFrom],
    )
    return result.rows[0] ?? null
  }

  async function findRackPlacementReference(rackPlacementId) {
    const result = await repository.query(
      `SELECT id, rack_id, occupied_from, occupied_to
       FROM rack_placements
       WHERE id = $1`,
      [rackPlacementId],
    )
    return result.rows[0] ?? null
  }

  async function findRackPlacementForUpdate(rackPlacementId) {
    const result = await repository.query(
      `SELECT id, rack_id, occupied_from, occupied_to
       FROM rack_placements
       WHERE id = $1
       FOR UPDATE`,
      [rackPlacementId],
    )
    return result.rows[0] ?? null
  }

  async function endRackPlacement(rackPlacementId, occupiedTo) {
    const result = await repository.query(
      `UPDATE rack_placements
       SET occupied_to = $2
       WHERE id = $1
         AND occupied_to IS NULL
       RETURNING id`,
      [rackPlacementId, occupiedTo],
    )
    return result.rows[0] ?? null
  }

  return Object.freeze({
    listRackPlacements,
    listRackPlacementsPage,
    findRackPlacementById,
    findSiteForRackCreate,
    findDeviceForCreate,
    findOverlappingRackPlacement,
    findOverlappingDevicePlacement,
    createRackPlacement,
    findRackPlacementReference,
    findRackPlacementForUpdate,
    endRackPlacement,
  })
}
