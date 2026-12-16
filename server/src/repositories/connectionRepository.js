import { createDatabaseRepository } from './databaseRepository.js'
import { executePaginatedList } from './paginatedList.js'

const CONNECTION_FIELDS = `
  connection.id,
  connection.connection_type,
  connection.created_at,
  connection.ended_at,
  connection.description,
  connection.verification_status,
  COALESCE(endpoint_data.endpoints, '[]'::jsonb) AS endpoints`

const CONNECTION_ENDPOINTS = `
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(
      jsonb_build_object(
        'endpointRole', endpoint.endpoint_role,
        'interface', CASE
          WHEN network_interface.id IS NULL THEN NULL
          ELSE jsonb_build_object(
            'id', network_interface.id,
            'name', network_interface.name,
            'administrativeStatus', network_interface.administrative_status,
            'vlanMode', network_interface.vlan_mode,
            'macAddress', network_interface.mac_address,
            'description', network_interface.description,
            'device', CASE
              WHEN device.id IS NULL THEN NULL
              ELSE jsonb_build_object(
                'id', device.id,
                'name', device.name,
                'hostname', device.hostname,
                'status', device.status,
                'site', CASE
                  WHEN site.id IS NULL THEN NULL
                  ELSE jsonb_build_object(
                    'id', site.id,
                    'code', site.code,
                    'displayName', site.display_name
                  )
                END
              )
            END
          )
        END
      )
      ORDER BY endpoint.endpoint_role ASC
    ) AS endpoints
    FROM connection_endpoints AS endpoint
    LEFT JOIN interfaces AS network_interface
      ON network_interface.id = endpoint.interface_id
    LEFT JOIN devices AS device
      ON device.site_id = network_interface.site_id
     AND device.id = network_interface.device_id
    LEFT JOIN sites AS site
      ON site.id = network_interface.site_id
    WHERE endpoint.connection_id = connection.id
  ) AS endpoint_data ON TRUE`

export function createConnectionRepository(client) {
  const repository = createDatabaseRepository(client)

  async function findInterfaces(interfaceIds, lockTargets) {
    const result = await repository.query(
      `SELECT network_interface.id,
              network_interface.site_id,
              network_interface.device_id,
              network_interface.administrative_status,
              device.status AS device_status,
              site.is_active AS site_is_active
       FROM interfaces AS network_interface
       JOIN devices AS device
         ON device.site_id = network_interface.site_id
        AND device.id = network_interface.device_id
       JOIN sites AS site ON site.id = network_interface.site_id
       WHERE network_interface.id = ANY($1::uuid[])
       ORDER BY network_interface.id ASC
       FOR UPDATE OF ${lockTargets}`,
      [interfaceIds],
    )
    return result.rows
  }

  async function findInterfacesForCreate(interfaceIds) {
    return findInterfaces(interfaceIds, 'device, network_interface')
  }

  async function findInterfacesForUpdate(interfaceIds) {
    return findInterfaces(interfaceIds, 'network_interface')
  }

  async function findActiveClaims(interfaceIds) {
    const result = await repository.query(
      `SELECT interface_id
       FROM active_physical_connection_claims
       WHERE interface_id = ANY($1::uuid[])
       ORDER BY interface_id ASC`,
      [interfaceIds],
    )
    return result.rows
  }

  async function createPhysicalConnection({ id, description, verificationStatus }) {
    const result = await repository.query(
      `INSERT INTO connections (id, connection_type, ended_at, description, verification_status)
       VALUES ($1, 'physical', NULL, $2, $3)
       RETURNING id`,
      [id, description, verificationStatus],
    )
    return result.rows[0] ?? null
  }

  async function createConnectionEndpoint({ connectionId, endpointRole, interfaceId }) {
    const result = await repository.query(
      `INSERT INTO connection_endpoints (connection_id, endpoint_role, interface_id)
       VALUES ($1, $2, $3)
       RETURNING connection_id`,
      [connectionId, endpointRole, interfaceId],
    )
    return result.rows[0] ?? null
  }

  async function createActiveClaim({ connectionId, endpointRole, interfaceId }) {
    const result = await repository.query(
      `INSERT INTO active_physical_connection_claims (
         connection_id, endpoint_role, interface_id
       )
       VALUES ($1, $2, $3)
       RETURNING connection_id`,
      [connectionId, endpointRole, interfaceId],
    )
    return result.rows[0] ?? null
  }

  async function findConnectionForUpdate(connectionId) {
    const result = await repository.query(
      `SELECT id, connection_type, created_at, ended_at, description, verification_status
       FROM connections
       WHERE id = $1
       FOR UPDATE`,
      [connectionId],
    )
    return result.rows[0] ?? null
  }

  async function findConnectionEndpointIds(connectionId) {
    const result = await repository.query(
      `SELECT endpoint_role, interface_id
       FROM connection_endpoints
       WHERE connection_id = $1
       ORDER BY interface_id ASC, endpoint_role ASC`,
      [connectionId],
    )
    return result.rows
  }

  async function updateConnectionDescription(connectionId, description) {
    const result = await repository.query(
      `UPDATE connections
       SET description = $2
       WHERE id = $1
         AND description IS DISTINCT FROM $2
       RETURNING id`,
      [connectionId, description],
    )
    return result.rows[0] ?? null
  }

  async function updateConnectionVerificationStatus(connectionId, verificationStatus) {
    const result = await repository.query(
      `UPDATE connections
       SET verification_status = $2
       WHERE id = $1
         AND verification_status IS DISTINCT FROM $2
       RETURNING id`,
      [connectionId, verificationStatus],
    )
    return result.rows[0] ?? null
  }

  async function endConnection(connectionId) {
    const result = await repository.query(
      `UPDATE connections
       SET ended_at = clock_timestamp()
       WHERE id = $1
         AND connection_type = 'physical'
         AND ended_at IS NULL
       RETURNING id`,
      [connectionId],
    )
    return result.rows[0] ?? null
  }

  async function deleteActiveClaims(connectionId) {
    const result = await repository.query(
      `DELETE FROM active_physical_connection_claims
       WHERE connection_id = $1
       RETURNING interface_id`,
      [connectionId],
    )
    return result.rows
  }

  async function listConnections() {
    const result = await repository.query(
      `SELECT ${CONNECTION_FIELDS}
       FROM connections AS connection
       ${CONNECTION_ENDPOINTS}
       ORDER BY connection.created_at ASC, connection.id ASC`,
    )
    return result.rows
  }

  async function listConnectionsPage(options) {
    return executePaginatedList(repository, {
      fields: CONNECTION_FIELDS,
      from: `FROM connections AS connection
       ${CONNECTION_ENDPOINTS}`,
      orderBy: `connection.created_at ASC, connection.id ASC`,
      searchExpressions: [
        'connection.connection_type::text ILIKE $1',
        'connection.description ILIKE $1',
        `EXISTS (
          SELECT 1
          FROM connection_endpoints AS endpoint
          JOIN interfaces AS network_interface
            ON network_interface.id = endpoint.interface_id
          JOIN devices AS device
            ON device.id = network_interface.device_id
           AND device.site_id = network_interface.site_id
          JOIN sites AS site ON site.id = network_interface.site_id
          WHERE endpoint.connection_id = connection.id
            AND (
              network_interface.name ILIKE $1
              OR network_interface.mac_address::text ILIKE $1
              OR device.name ILIKE $1
              OR device.hostname ILIKE $1
              OR site.code ILIKE $1
              OR site.display_name ILIKE $1
            )
        )`,
      ],
      siteFilter: `connection.connection_type = 'physical' AND EXISTS (
        SELECT 1
        FROM connection_endpoints AS selected_endpoint
        JOIN interfaces AS selected_interface
          ON selected_interface.id = selected_endpoint.interface_id
        WHERE selected_endpoint.connection_id = connection.id
          AND selected_interface.site_id = $siteId
      )`,
      options,
    })
  }

  async function findConnectionById(connectionId) {
    const result = await repository.query(
      `SELECT ${CONNECTION_FIELDS}
       FROM connections AS connection
       ${CONNECTION_ENDPOINTS}
       WHERE connection.id = $1`,
      [connectionId],
    )
    return result.rows[0] ?? null
  }

  return Object.freeze({
    listConnections,
    listConnectionsPage,
    findConnectionById,
    findInterfacesForCreate,
    findInterfacesForUpdate,
    findActiveClaims,
    createPhysicalConnection,
    createConnectionEndpoint,
    createActiveClaim,
    findConnectionForUpdate,
    findConnectionEndpointIds,
    updateConnectionDescription,
    updateConnectionVerificationStatus,
    endConnection,
    deleteActiveClaims,
  })
}
