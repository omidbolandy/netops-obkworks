import { createDatabaseRepository } from './databaseRepository.js'
import { executePaginatedList } from './paginatedList.js'

const NETWORK_PREFIX_FIELDS = `
  network_prefix.id,
  network_prefix.site_id,
  site.code AS site_code,
  site.display_name AS site_display_name,
  site.is_active AS site_is_active,
  network_prefix.parent_prefix_id,
  parent_prefix.prefix AS parent_prefix_value,
  network_prefix.prefix,
  network_prefix.retired_at,
  network_prefix.description,
  network_prefix.created_at,
  network_prefix.updated_at`

const NETWORK_PREFIX_RELATIONSHIPS = `
  FROM network_prefixes AS network_prefix
  LEFT JOIN sites AS site ON site.id = network_prefix.site_id
  LEFT JOIN network_prefixes AS parent_prefix
    ON parent_prefix.site_id = network_prefix.site_id
   AND parent_prefix.id = network_prefix.parent_prefix_id`

export function createNetworkPrefixRepository(client) {
  const repository = createDatabaseRepository(client)

  async function listNetworkPrefixes() {
    const result = await repository.query(
      `SELECT ${NETWORK_PREFIX_FIELDS}
       ${NETWORK_PREFIX_RELATIONSHIPS}
       ORDER BY site.code ASC, network_prefix.prefix ASC, network_prefix.id ASC`,
    )
    return result.rows
  }

  async function listNetworkPrefixesPage(options) {
    return executePaginatedList(repository, {
      fields: NETWORK_PREFIX_FIELDS,
      from: `${NETWORK_PREFIX_RELATIONSHIPS}`,
      orderBy: `site.code ASC, network_prefix.prefix ASC, network_prefix.id ASC`,
      searchExpressions: [
        'site.code ILIKE $1',
        'site.display_name ILIKE $1',
        'network_prefix.prefix::text ILIKE $1',
        'network_prefix.description ILIKE $1',
      ],
      siteFilter: 'network_prefix.site_id = $siteId',
      options,
    })
  }

  async function findNetworkPrefixById(prefixId) {
    const result = await repository.query(
      `SELECT ${NETWORK_PREFIX_FIELDS}
       ${NETWORK_PREFIX_RELATIONSHIPS}
       WHERE network_prefix.id = $1`,
      [prefixId],
    )
    return result.rows[0] ?? null
  }

  async function findSiteForPrefixCreate(siteId) {
    const result = await repository.query(
      `SELECT id, is_active
       FROM sites
       WHERE id = $1
       FOR UPDATE`,
      [siteId],
    )
    return result.rows[0] ?? null
  }

  async function findParentPrefixForCreate(siteId, parentPrefixId) {
    const result = await repository.query(
      `SELECT id, prefix, retired_at
       FROM network_prefixes
       WHERE site_id = $1 AND id = $2
       FOR UPDATE`,
      [siteId, parentPrefixId],
    )
    return result.rows[0] ?? null
  }

  async function createNetworkPrefix({
    id,
    siteId,
    parentPrefixId,
    prefix,
    description,
  }) {
    const result = await repository.query(
      `INSERT INTO network_prefixes (id, site_id, parent_prefix_id, prefix, description)
       VALUES ($1, $2, $3, $4::cidr, $5)
       RETURNING id`,
      [id, siteId, parentPrefixId, prefix, description],
    )
    if (!result.rows[0]) return null
    return findNetworkPrefixById(result.rows[0].id)
  }

  async function findNetworkPrefixForUpdate(prefixId) {
    const result = await repository.query(
      `SELECT id, site_id, prefix, parent_prefix_id, retired_at, description
       FROM network_prefixes
       WHERE id = $1
       FOR UPDATE`,
      [prefixId],
    )
    return result.rows[0] ?? null
  }

  async function updateNetworkPrefixDescription(prefixId, description) {
    const result = await repository.query(
      `UPDATE network_prefixes
       SET description = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND description IS DISTINCT FROM $1
       RETURNING id`,
      [description, prefixId],
    )
    if (!result.rows[0]) return null
    return findNetworkPrefixById(result.rows[0].id)
  }

  async function findRetireStatus(prefixId) {
    const result = await repository.query(
      `SELECT id, site_id, retired_at,
              EXISTS (SELECT 1 FROM network_prefixes child WHERE child.site_id = network_prefixes.site_id AND child.parent_prefix_id = network_prefixes.id) AS has_children,
              EXISTS (SELECT 1 FROM ip_addresses ip WHERE ip.site_id = network_prefixes.site_id AND ip.prefix_id = network_prefixes.id) AS has_ip_addresses
       FROM network_prefixes
       WHERE id = $1
       FOR UPDATE`,
      [prefixId],
    )
    return result.rows[0] ?? null
  }

  async function findDirectChildrenForReplacement(siteId, prefixId) {
    const result = await repository.query(
      `SELECT id, site_id, prefix, retired_at
       FROM network_prefixes
       WHERE site_id = $1 AND parent_prefix_id = $2
       ORDER BY id ASC
       FOR UPDATE`,
      [siteId, prefixId],
    )
    return result.rows
  }

  async function retireNetworkPrefix(prefixId) {
    const result = await repository.query(
      `UPDATE network_prefixes
       SET retired_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND retired_at IS NULL
       RETURNING id`,
      [prefixId],
    )
    if (!result.rows[0]) return null
    return findNetworkPrefixById(result.rows[0].id)
  }

  async function replaceNetworkPrefix({
    originalPrefixId,
    replacementPrefixId,
    newSiteId,
    newParentPrefixId,
    replacementPrefix,
    description,
  }) {
    const result = await repository.query(
      `INSERT INTO network_prefixes (id, site_id, parent_prefix_id, prefix, description)
       VALUES ($1, $2, $3, $4::cidr, $5)
       RETURNING id`,
      [replacementPrefixId, newSiteId, newParentPrefixId, replacementPrefix, description],
    )
    if (!result.rows[0]) return null

    await repository.query(
      `UPDATE network_prefixes
       SET parent_prefix_id = $1
       WHERE site_id = $2 AND parent_prefix_id = $3`,
      [replacementPrefixId, newSiteId, originalPrefixId],
    )

    await repository.query(
      `UPDATE ip_addresses
       SET prefix_id = $1, updated_at = CURRENT_TIMESTAMP
       WHERE site_id = $2 AND prefix_id = $3`,
      [replacementPrefixId, newSiteId, originalPrefixId],
    )

    await repository.query(
      `UPDATE network_prefixes
       SET retired_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND retired_at IS NULL`,
      [originalPrefixId],
    )

    return findNetworkPrefixById(replacementPrefixId)
  }

  return Object.freeze({
    listNetworkPrefixes,
    listNetworkPrefixesPage,
    findNetworkPrefixById,
    findSiteForPrefixCreate,
    findParentPrefixForCreate,
    createNetworkPrefix,
    findNetworkPrefixForUpdate,
    updateNetworkPrefixDescription,
    findRetireStatus,
    findDirectChildrenForReplacement,
    retireNetworkPrefix,
    replaceNetworkPrefix,
  })
}
