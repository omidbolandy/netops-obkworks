import { createDatabaseRepository } from './databaseRepository.js'
import { executePaginatedList } from './paginatedList.js'

const SITE_FIELDS = `
  id,
  code,
  display_name,
  address,
  timezone,
  site_type,
  is_active,
  created_at,
  updated_at`

export function createSiteRepository(client) {
  const repository = createDatabaseRepository(client)

  async function listSites() {
    const result = await repository.query(
      `SELECT ${SITE_FIELDS}
       FROM sites
       ORDER BY code ASC, id ASC`,
    )
    return result.rows
  }

  async function listSitesPage(options) {
    return executePaginatedList(repository, {
      fields: SITE_FIELDS,
      from: `FROM sites`,
      orderBy: `code ASC, id ASC`,
      searchExpressions: [
        'code ILIKE $1',
        'display_name ILIKE $1',
        'address ILIKE $1',
        'timezone ILIKE $1',
        'site_type ILIKE $1',
      ],
      options,
    })
  }

  async function findSiteById(siteId) {
    const result = await repository.query(
      `SELECT ${SITE_FIELDS}
       FROM sites
       WHERE id = $1`,
      [siteId],
    )
    return result.rows[0] ?? null
  }

  async function findSiteForUpdate(siteId) {
    const result = await repository.query(
      `SELECT ${SITE_FIELDS}
       FROM sites
       WHERE id = $1
       FOR UPDATE`,
      [siteId],
    )
    return result.rows[0] ?? null
  }

  async function createSite({ id, code, displayName, address, timezone, siteType }) {
    const result = await repository.query(
      `INSERT INTO sites (id, code, display_name, address, timezone, site_type)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (code) DO NOTHING
       RETURNING ${SITE_FIELDS}`,
      [id, code, displayName, address, timezone, siteType],
    )
    return result.rows[0] ?? null
  }

  async function updateSiteDisplayName(siteId, displayName) {
    const result = await repository.query(
      `UPDATE sites
       SET display_name = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND display_name IS DISTINCT FROM $1
       RETURNING ${SITE_FIELDS}`,
      [displayName, siteId],
    )
    return result.rows[0] ?? null
  }

  async function deactivateSite(siteId) {
    const result = await repository.query(
      `UPDATE sites
       SET is_active = false, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND is_active = true
       RETURNING ${SITE_FIELDS}`,
      [siteId],
    )
    return result.rows[0] ?? null
  }

  return Object.freeze({
    listSites,
    listSitesPage,
    findSiteById,
    findSiteForUpdate,
    createSite,
    updateSiteDisplayName,
    deactivateSite,
  })
}
