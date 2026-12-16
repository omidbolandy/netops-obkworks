import { createDatabaseRepository } from './databaseRepository.js'

const REPORTS = Object.freeze({
  sites: {
    defaultSort: 'code',
    defaultDirection: 'ASC',
    sort: {
      code: 'sort_code',
      displayName: 'sort_display_name',
      siteType: 'sort_site_type',
      isActive: 'sort_is_active',
      createdAt: 'sort_created_at',
      updatedAt: 'sort_updated_at',
      id: 'id',
    },
  },
  devices: {
    defaultSort: 'name',
    defaultDirection: 'ASC',
    sort: {
      name: 'sort_name',
      hostname: 'sort_hostname',
      status: 'sort_status',
      createdAt: 'sort_created_at',
      updatedAt: 'sort_updated_at',
      id: 'id',
    },
  },
  interfaces: {
    defaultSort: 'id',
    defaultDirection: 'ASC',
    sort: {
      name: 'sort_name',
      administrativeStatus: 'sort_administrative_status',
      vlanMode: 'sort_vlan_mode',
      createdAt: 'sort_created_at',
      updatedAt: 'sort_updated_at',
      id: 'id',
    },
  },
  vlans: {
    defaultSort: 'vlanNumber',
    defaultDirection: 'ASC',
    sort: {
      vlanNumber: 'sort_vlan_number',
      name: 'sort_name',
      createdAt: 'sort_created_at',
      updatedAt: 'sort_updated_at',
      id: 'id',
    },
  },
  prefixes: {
    defaultSort: 'prefix',
    defaultDirection: 'ASC',
    sort: {
      prefix: 'sort_prefix',
      retiredAt: 'sort_retired_at',
      createdAt: 'sort_created_at',
      updatedAt: 'sort_updated_at',
      id: 'id',
    },
  },
  addresses: {
    defaultSort: 'address',
    defaultDirection: 'ASC',
    sort: {
      address: 'sort_address',
      createdAt: 'sort_created_at',
      updatedAt: 'sort_updated_at',
      id: 'id',
    },
  },
  racks: {
    defaultSort: 'code',
    defaultDirection: 'ASC',
    sort: {
      code: 'sort_code',
      name: 'sort_name',
      capacityUnits: 'sort_capacity_units',
      location: 'sort_location',
      createdAt: 'sort_created_at',
      updatedAt: 'sort_updated_at',
      id: 'id',
    },
  },
  placements: {
    defaultSort: 'occupiedFrom',
    defaultDirection: 'DESC',
    sort: {
      occupiedFrom: 'sort_occupied_from',
      occupiedTo: 'sort_occupied_to',
      startUnit: 'sort_start_unit',
      endUnit: 'sort_end_unit',
      rackId: 'sort_rack_id',
      deviceId: 'sort_device_id',
      id: 'id',
    },
  },
  connections: {
    defaultSort: 'createdAt',
    defaultDirection: 'DESC',
    sort: {
      createdAt: 'sort_created_at',
      endedAt: 'sort_ended_at',
      connectionType: 'sort_connection_type',
      id: 'id',
    },
  },
})

function getOrder(report, query) {
  const config = REPORTS[report]
  const key = query.sortBy ?? config.defaultSort
  const direction = (query.sortOrder ?? (query.sortBy ? 'asc' : config.defaultDirection))
    .toUpperCase()
  const column = config.sort[key]
  if (!column || !['ASC', 'DESC'].includes(direction)) {
    throw new TypeError('Report sorting must be validated before repository execution')
  }
  return `${column} ${direction}, id ASC`
}

function buildFilterReferences(references) {
  if (references.length === 0) return 'SELECT TRUE AS references_exist'
  return `SELECT ${references.map(({ field, parameter, table }) =>
    `EXISTS (SELECT 1 FROM ${table} WHERE id = ${parameter}) AS "${field}_exists"`)
    .join(', ')}`
}

function runPagedQuery(repository, {
  report,
  query,
  select,
  from,
  where = [],
  values = [],
  refs = [],
  ctes = '',
  asOfParameter,
}) {
  const orderBy = getOrder(report, query)
  const limitParameter = values.length + 1
  const offsetParameter = values.length + 2
  const withParts = [
    ...(ctes ? [ctes] : []),
    `source_rows AS MATERIALIZED (
       SELECT ${select}
       FROM ${from}
       WHERE ${where.length ? where.join(' AND ') : 'TRUE'}
     )`,
    `page_rows AS (
       SELECT *
       FROM source_rows
       ORDER BY ${orderBy}
       LIMIT $${limitParameter}::int
       OFFSET $${offsetParameter}::bigint
     )`,
    `page AS (
       SELECT COALESCE(
         jsonb_agg(item ORDER BY ${orderBy}),
         '[]'::jsonb
       ) AS items
       FROM page_rows
     )`,
    'total AS (SELECT count(*)::text AS total FROM source_rows)',
    `filter_refs AS (${buildFilterReferences(refs)})`,
  ].filter(Boolean).join(',\n')
  const referenceSelection = asOfParameter
    ? ', ref_time.as_of_text AS as_of'
    : ''
  const referenceJoin = asOfParameter
    ? ' CROSS JOIN ref_time'
    : ''
  return repository.query(
    `WITH ${withParts}
     SELECT page.items, total.total, filter_refs.*${referenceSelection}
     FROM page
     CROSS JOIN total
     CROSS JOIN filter_refs${referenceJoin}`,
    [...values, query.limit, query.offset],
  )
}

function addParam(values, value, type = 'text') {
  values.push(value)
  return `$${values.length}::${type}`
}

function addUuidFilter({ query, values, where, refs }, field, column, table) {
  if (query[field] === undefined) return
  const parameter = addParam(values, query[field], 'uuid')
  where.push(`${column} = ${parameter}`)
  refs.push({ field, parameter, table })
}

function buildReport(repository, report, query) {
  const values = []
  const where = []
  const refs = []
  let select
  let from
  let ctes = ''
  let asOfParameter

  if (report === 'sites') {
    from = 'sites AS site'
    select = `
      site.id AS id,
      jsonb_build_object(
        'id', site.id, 'code', site.code, 'displayName', site.display_name,
        'address', site.address, 'timezone', site.timezone, 'siteType', site.site_type,
        'isActive', site.is_active, 'createdAt', site.created_at, 'updatedAt', site.updated_at
      ) AS item,
      site.code AS sort_code, site.display_name AS sort_display_name,
      site.site_type AS sort_site_type, site.is_active AS sort_is_active,
      site.created_at AS sort_created_at, site.updated_at AS sort_updated_at`
    if (query.isActive && query.isActive !== 'all') {
      const active = query.isActive === 'active'
      where.push(`site.is_active = ${addParam(values, active, 'boolean')}`)
    }
    if (query.siteType !== undefined) {
      where.push(`site.site_type = ${addParam(values, query.siteType, 'text')}`)
    }
  } else if (report === 'devices') {
    from = `devices AS device
      JOIN sites AS site ON site.id = device.site_id
      JOIN device_types AS device_type ON device_type.id = device.device_type_id`
    select = `
      device.id AS id,
      jsonb_build_object(
        'id', device.id,
        'site', jsonb_build_object('id', site.id, 'code', site.code, 'displayName', site.display_name),
        'deviceType', jsonb_build_object(
          'id', device_type.id, 'code', device_type.code, 'displayName', device_type.display_name
        ),
        'name', device.name, 'hostname', device.hostname, 'manufacturer', device.manufacturer,
        'model', device.model, 'serialNumber', device.serial_number, 'status', device.status,
        'createdAt', device.created_at, 'updatedAt', device.updated_at
      ) AS item,
      device.name AS sort_name, device.hostname AS sort_hostname,
      device.status AS sort_status, device.created_at AS sort_created_at,
      device.updated_at AS sort_updated_at`
    addUuidFilter({ query, values, where, refs }, 'siteId', 'device.site_id', 'sites')
    addUuidFilter({ query, values, where, refs }, 'deviceTypeId', 'device.device_type_id', 'device_types')
    if (query.status !== undefined) {
      where.push(`device.status = ${addParam(values, query.status)}`)
    }
  } else if (report === 'interfaces') {
    from = `interfaces AS network_interface
      JOIN devices AS device
        ON device.site_id = network_interface.site_id
       AND device.id = network_interface.device_id
      JOIN sites AS site ON site.id = network_interface.site_id`
    const membershipMode = query.membershipMode ?? null
    const membershipParameter = addParam(values, membershipMode)
    select = `
      network_interface.id AS id,
      jsonb_build_object(
        'id', network_interface.id,
        'siteId', network_interface.site_id,
        'deviceId', network_interface.device_id,
        'site', jsonb_build_object('id', site.id, 'code', site.code, 'displayName', site.display_name),
        'device', jsonb_build_object(
          'id', device.id, 'name', device.name, 'hostname', device.hostname, 'status', device.status
        ),
        'name', network_interface.name,
        'administrativeStatus', network_interface.administrative_status,
        'vlanMode', network_interface.vlan_mode, 'macAddress', network_interface.mac_address,
        'description', network_interface.description,
        'createdAt', network_interface.created_at, 'updatedAt', network_interface.updated_at,
        'vlanMemberships', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', membership.id, 'vlanId', vlan.id, 'vlanNumber', vlan.vlan_number,
              'vlanName', vlan.name, 'membershipMode', membership.membership_mode,
              'createdAt', membership.created_at
            ) ORDER BY vlan.vlan_number ASC, membership.id ASC
          )
          FROM interface_vlan_memberships AS membership
          JOIN vlans AS vlan
            ON vlan.site_id = membership.site_id AND vlan.id = membership.vlan_id
          WHERE membership.interface_id = network_interface.id
            AND (${membershipParameter} IS NULL
                 OR membership.membership_mode = ${membershipParameter})
        ), '[]'::jsonb)
      ) AS item,
      network_interface.name AS sort_name,
      network_interface.administrative_status AS sort_administrative_status,
      network_interface.vlan_mode AS sort_vlan_mode,
      network_interface.created_at AS sort_created_at,
      network_interface.updated_at AS sort_updated_at`
    addUuidFilter({ query, values, where, refs }, 'siteId', 'network_interface.site_id', 'sites')
    addUuidFilter({ query, values, where, refs }, 'deviceId', 'network_interface.device_id', 'devices')
    if (query.administrativeStatus !== undefined) {
      where.push(`network_interface.administrative_status = ${addParam(values, query.administrativeStatus)}`)
    }
    if (query.membershipMode !== undefined) {
      where.push(`EXISTS (
        SELECT 1 FROM interface_vlan_memberships AS matching_membership
        WHERE matching_membership.interface_id = network_interface.id
          AND matching_membership.membership_mode = ${membershipParameter}::text
      )`)
    }
  } else if (report === 'vlans') {
    from = `vlans AS vlan
      JOIN sites AS site ON site.id = vlan.site_id`
    select = `
      vlan.id AS id,
      jsonb_build_object(
        'id', vlan.id,
        'site', jsonb_build_object('id', site.id, 'code', site.code, 'displayName', site.display_name),
        'vlanNumber', vlan.vlan_number, 'name', vlan.name, 'description', vlan.description,
        'createdAt', vlan.created_at, 'updatedAt', vlan.updated_at,
        'membershipCounts', (
          SELECT jsonb_build_object(
            'total', count(*)::text,
            'access', count(*) FILTER (WHERE membership.membership_mode = 'access')::text,
            'tagged', count(*) FILTER (WHERE membership.membership_mode = 'tagged')::text,
            'native', count(*) FILTER (WHERE membership.membership_mode = 'native')::text
          )
          FROM interface_vlan_memberships AS membership
          WHERE membership.vlan_id = vlan.id
        )
      ) AS item,
      vlan.vlan_number AS sort_vlan_number, vlan.name AS sort_name,
      vlan.created_at AS sort_created_at, vlan.updated_at AS sort_updated_at`
    addUuidFilter({ query, values, where, refs }, 'siteId', 'vlan.site_id', 'sites')
    if (query.vlanNumber !== undefined) {
      where.push(`vlan.vlan_number = ${addParam(values, query.vlanNumber, 'int')}`)
    }
  } else if (report === 'prefixes') {
    from = `network_prefixes AS network_prefix
      JOIN sites AS site ON site.id = network_prefix.site_id
      LEFT JOIN network_prefixes AS parent_prefix
        ON parent_prefix.site_id = network_prefix.site_id
       AND parent_prefix.id = network_prefix.parent_prefix_id`
    select = `
      network_prefix.id AS id,
      jsonb_build_object(
        'id', network_prefix.id,
        'site', jsonb_build_object('id', site.id, 'code', site.code, 'displayName', site.display_name),
        'prefix', network_prefix.prefix::text,
        'parentPrefix', CASE
          WHEN parent_prefix.id IS NULL THEN NULL
          ELSE jsonb_build_object('id', parent_prefix.id, 'prefix', parent_prefix.prefix::text)
        END,
        'description', network_prefix.description, 'retiredAt', network_prefix.retired_at,
        'createdAt', network_prefix.created_at, 'updatedAt', network_prefix.updated_at
      ) AS item,
      network_prefix.prefix AS sort_prefix, network_prefix.retired_at AS sort_retired_at,
      network_prefix.created_at AS sort_created_at, network_prefix.updated_at AS sort_updated_at`
    addUuidFilter({ query, values, where, refs }, 'siteId', 'network_prefix.site_id', 'sites')
    if (query.retirementStatus && query.retirementStatus !== 'all') {
      where.push(query.retirementStatus === 'active'
        ? 'network_prefix.retired_at IS NULL'
        : 'network_prefix.retired_at IS NOT NULL')
    }
    if (query.addressFamily !== undefined) {
      where.push(`family(network_prefix.prefix::inet) = ${query.addressFamily === 'ipv4' ? 4 : 6}`)
    }
  } else if (report === 'addresses') {
    from = `ip_addresses AS ip_address
      JOIN sites AS site ON site.id = ip_address.site_id
      JOIN network_prefixes AS prefix
        ON prefix.site_id = ip_address.site_id AND prefix.id = ip_address.prefix_id
      LEFT JOIN interface_ip_assignments AS assignment
        ON assignment.site_id = ip_address.site_id
       AND assignment.ip_address_id = ip_address.id
       AND assignment.released_at IS NULL
      LEFT JOIN interfaces AS network_interface
        ON network_interface.site_id = assignment.site_id
       AND network_interface.id = assignment.interface_id
      LEFT JOIN devices AS device
        ON device.site_id = network_interface.site_id
       AND device.id = network_interface.device_id`
    select = `
      ip_address.id AS id,
      jsonb_build_object(
        'id', ip_address.id,
        'site', jsonb_build_object('id', site.id, 'code', site.code, 'displayName', site.display_name),
        'prefix', jsonb_build_object(
          'id', prefix.id, 'cidr', prefix.prefix::text, 'retiredAt', prefix.retired_at
        ),
        'address', ip_address.address::text, 'description', ip_address.description,
        'assignmentStatus', CASE WHEN assignment.id IS NULL THEN 'unassigned' ELSE 'assigned' END,
        'interfaceId', assignment.interface_id, 'deviceId', device.id,
        'assignedAt', assignment.assigned_at
      ) AS item,
      ip_address.address AS sort_address, ip_address.created_at AS sort_created_at,
      ip_address.updated_at AS sort_updated_at`
    addUuidFilter({ query, values, where, refs }, 'siteId', 'ip_address.site_id', 'sites')
    addUuidFilter({ query, values, where, refs }, 'prefixId', 'ip_address.prefix_id', 'network_prefixes')
    if (query.assignmentStatus === 'assigned') where.push('assignment.id IS NOT NULL')
    if (query.assignmentStatus === 'unassigned') where.push('assignment.id IS NULL')
    if (query.addressFamily !== undefined) {
      where.push(`family(ip_address.address) = ${query.addressFamily === 'ipv4' ? 4 : 6}`)
    }
  } else if (report === 'racks') {
    values.push(query.asOf ?? null)
    asOfParameter = '$1'
    ctes = `ref_time AS (
      SELECT reference.as_of,
        COALESCE(
          reference.supplied_as_of,
          to_char(reference.as_of AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
        ) AS as_of_text
      FROM (
        SELECT COALESCE($1::timestamptz, statement_timestamp()) AS as_of,
          $1::text AS supplied_as_of
      ) AS reference
    )`
    from = `racks AS rack
      JOIN sites AS site ON site.id = rack.site_id
      CROSS JOIN ref_time`
    select = `
      rack.id AS id,
      jsonb_build_object(
        'id', rack.id, 'siteId', rack.site_id,
        'site', jsonb_build_object('id', site.id, 'code', site.code, 'displayName', site.display_name),
        'code', rack.code, 'name', rack.name, 'capacityUnits', rack.capacity_units,
        'location', rack.location, 'createdAt', rack.created_at, 'updatedAt', rack.updated_at,
        'occupiedUnits', COALESCE(occupancy.units, 0)::text,
        'availableUnits', (rack.capacity_units - COALESCE(occupancy.units, 0))::text
      ) AS item,
      rack.code AS sort_code, rack.name AS sort_name,
      rack.capacity_units AS sort_capacity_units, rack.location AS sort_location,
      rack.created_at AS sort_created_at, rack.updated_at AS sort_updated_at`
    addUuidFilter({ query, values, where, refs }, 'siteId', 'rack.site_id', 'sites')
  } else if (report === 'placements') {
    values.push(query.asOf ?? null)
    asOfParameter = '$1'
    ctes = `ref_time AS (
      SELECT reference.as_of,
        COALESCE(
          reference.supplied_as_of,
          to_char(reference.as_of AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
        ) AS as_of_text
      FROM (
        SELECT COALESCE($1::timestamptz, statement_timestamp()) AS as_of,
          $1::text AS supplied_as_of
      ) AS reference
    )`
    from = `rack_placements AS placement
      JOIN sites AS site ON site.id = placement.site_id
      JOIN racks AS rack
        ON rack.site_id = placement.site_id AND rack.id = placement.rack_id
      JOIN devices AS device
        ON device.site_id = placement.site_id AND device.id = placement.device_id
      CROSS JOIN ref_time`
    select = `
      placement.id AS id,
      jsonb_build_object(
        'id', placement.id, 'siteId', placement.site_id,
        'site', jsonb_build_object('id', site.id, 'code', site.code, 'displayName', site.display_name),
        'rackId', rack.id,
        'rack', jsonb_build_object(
          'id', rack.id, 'code', rack.code, 'name', rack.name,
          'capacityUnits', rack.capacity_units, 'location', rack.location
        ),
        'deviceId', device.id,
        'device', jsonb_build_object(
          'id', device.id, 'name', device.name, 'hostname', device.hostname, 'status', device.status
        ),
        'startUnit', placement.start_unit, 'endUnit', placement.end_unit,
        'occupiedFrom', placement.occupied_from, 'occupiedTo', placement.occupied_to,
        'statusAtAsOf', CASE
          WHEN placement.occupied_from > ref_time.as_of THEN 'scheduled'
          WHEN placement.occupied_to IS NULL OR placement.occupied_to > ref_time.as_of THEN 'current'
          ELSE 'ended'
        END
      ) AS item,
      placement.occupied_from AS sort_occupied_from, placement.occupied_to AS sort_occupied_to,
      placement.start_unit AS sort_start_unit, placement.end_unit AS sort_end_unit,
      placement.rack_id AS sort_rack_id, placement.device_id AS sort_device_id`
    addUuidFilter({ query, values, where, refs }, 'siteId', 'placement.site_id', 'sites')
    addUuidFilter({ query, values, where, refs }, 'rackId', 'placement.rack_id', 'racks')
    addUuidFilter({ query, values, where, refs }, 'deviceId', 'placement.device_id', 'devices')
    if (query.placementStatus && query.placementStatus !== 'all') {
      if (query.placementStatus === 'scheduled') {
        where.push('placement.occupied_from > ref_time.as_of')
      } else if (query.placementStatus === 'current') {
        where.push(`placement.occupied_from <= ref_time.as_of
          AND (placement.occupied_to IS NULL OR placement.occupied_to > ref_time.as_of)`)
      } else {
        where.push('placement.occupied_to <= ref_time.as_of')
      }
    }
  } else if (report === 'connections') {
    from = 'connections AS connection'
    select = `
      connection.id AS id,
      jsonb_build_object(
        'id', connection.id, 'connectionType', connection.connection_type,
        'createdAt', connection.created_at, 'endedAt', connection.ended_at,
        'description', connection.description,
        'endpoints', CASE WHEN connection.connection_type = 'logical' THEN '[]'::jsonb
          ELSE COALESCE((
            SELECT jsonb_agg(
              jsonb_build_object(
                'endpointRole', endpoint.endpoint_role,
                'interfaceId', network_interface.id,
                'interface', jsonb_build_object(
                  'id', network_interface.id, 'name', network_interface.name,
                  'administrativeStatus', network_interface.administrative_status,
                  'vlanMode', network_interface.vlan_mode, 'macAddress', network_interface.mac_address,
                  'description', network_interface.description
                ),
                'deviceId', device.id,
                'device', jsonb_build_object(
                  'id', device.id, 'name', device.name, 'hostname', device.hostname,
                  'status', device.status
                ),
                'siteId', site.id,
                'site', jsonb_build_object('id', site.id, 'code', site.code, 'displayName', site.display_name)
              ) ORDER BY endpoint.endpoint_role ASC
            )
            FROM connection_endpoints AS endpoint
            JOIN interfaces AS network_interface ON network_interface.id = endpoint.interface_id
            JOIN devices AS device
              ON device.site_id = network_interface.site_id AND device.id = network_interface.device_id
            JOIN sites AS site ON site.id = network_interface.site_id
            WHERE endpoint.connection_id = connection.id
          ), '[]'::jsonb)
        END
      ) AS item,
      connection.created_at AS sort_created_at, connection.ended_at AS sort_ended_at,
      connection.connection_type AS sort_connection_type`
    if (query.siteId !== undefined) {
      const parameter = addParam(values, query.siteId, 'uuid')
      where.push(`connection.connection_type = 'physical' AND EXISTS (
        SELECT 1
        FROM connection_endpoints AS matching_endpoint
        JOIN interfaces AS matching_interface
          ON matching_interface.id = matching_endpoint.interface_id
        WHERE matching_endpoint.connection_id = connection.id
          AND matching_interface.site_id = ${parameter}
      )`)
      refs.push({ field: 'siteId', parameter, table: 'sites' })
    }
    if (query.connectionType !== undefined) {
      where.push(`connection.connection_type = ${addParam(values, query.connectionType)}`)
    }
    if (query.ended !== undefined) {
      where.push(query.ended ? 'connection.ended_at IS NOT NULL' : 'connection.ended_at IS NULL')
    }
  } else {
    throw new TypeError(`Unsupported report: ${report}`)
  }

  if (report === 'racks') {
    from = `racks AS rack
      JOIN sites AS site ON site.id = rack.site_id
      CROSS JOIN ref_time
      LEFT JOIN LATERAL (
        SELECT sum(placement.end_unit::bigint - placement.start_unit::bigint + 1) AS units
        FROM rack_placements AS placement
        WHERE placement.rack_id = rack.id
          AND placement.occupied_from <= ref_time.as_of
          AND (placement.occupied_to IS NULL OR placement.occupied_to > ref_time.as_of)
      ) AS occupancy ON TRUE`
  }

  const referenceColumn = asOfParameter ? ', as_of' : ''
  const result = runPagedQuery(repository, {
    report,
    query,
    select,
    from,
    where,
    values,
    refs,
    ctes,
    asOfParameter,
  })

  return result.then(({ rows }) => {
    const row = rows[0]
    return {
      ...row,
      ...(referenceColumn ? { as_of: row.as_of } : {}),
    }
  })
}

export function createDashboardReportRepository(client) {
  const repository = createDatabaseRepository(client)

  async function getDashboardSummary(query) {
    const values = [query.siteId ?? null]
    const result = await repository.query(
      `WITH reference_time AS (
         SELECT statement_timestamp() AS generated_at
       ),
       selected_site AS (
         SELECT EXISTS (
           SELECT 1 FROM sites WHERE id = $1::uuid
         ) AS site_exists
       )
       SELECT selected_site.site_exists,
         jsonb_build_object(
           'generatedAt', reference_time.generated_at,
           'filters', jsonb_build_object('siteId', $1::uuid),
           'sites', jsonb_build_object(
             'total', (SELECT count(*)::text FROM sites s WHERE $1::uuid IS NULL OR s.id = $1::uuid),
             'active', (SELECT count(*)::text FROM sites s WHERE ($1::uuid IS NULL OR s.id = $1::uuid) AND s.is_active),
             'inactive', (SELECT count(*)::text FROM sites s WHERE ($1::uuid IS NULL OR s.id = $1::uuid) AND NOT s.is_active)
           ),
           'devices', jsonb_build_object(
             'total', (SELECT count(*)::text FROM devices d WHERE $1::uuid IS NULL OR d.site_id = $1::uuid),
             'active', (SELECT count(*)::text FROM devices d WHERE ($1::uuid IS NULL OR d.site_id = $1::uuid) AND d.status = 'active'),
             'inactive', (SELECT count(*)::text FROM devices d WHERE ($1::uuid IS NULL OR d.site_id = $1::uuid) AND d.status = 'inactive'),
             'maintenance', (SELECT count(*)::text FROM devices d WHERE ($1::uuid IS NULL OR d.site_id = $1::uuid) AND d.status = 'maintenance')
           ),
           'interfaces', jsonb_build_object(
             'total', (SELECT count(*)::text FROM interfaces i WHERE $1::uuid IS NULL OR i.site_id = $1::uuid),
             'administrativeEnabled', (SELECT count(*)::text FROM interfaces i WHERE ($1::uuid IS NULL OR i.site_id = $1::uuid) AND i.administrative_status = 'enabled'),
             'administrativeDisabled', (SELECT count(*)::text FROM interfaces i WHERE ($1::uuid IS NULL OR i.site_id = $1::uuid) AND i.administrative_status = 'disabled')
           ),
           'vlans', jsonb_build_object(
             'total', (SELECT count(*)::text FROM vlans v WHERE $1::uuid IS NULL OR v.site_id = $1::uuid),
             'memberships', jsonb_build_object(
               'total', (SELECT count(*)::text FROM interface_vlan_memberships m WHERE $1::uuid IS NULL OR m.site_id = $1::uuid),
               'byMembershipMode', jsonb_build_object(
                 'access', (SELECT count(*)::text FROM interface_vlan_memberships m WHERE ($1::uuid IS NULL OR m.site_id = $1::uuid) AND m.membership_mode = 'access'),
                 'tagged', (SELECT count(*)::text FROM interface_vlan_memberships m WHERE ($1::uuid IS NULL OR m.site_id = $1::uuid) AND m.membership_mode = 'tagged'),
                 'native', (SELECT count(*)::text FROM interface_vlan_memberships m WHERE ($1::uuid IS NULL OR m.site_id = $1::uuid) AND m.membership_mode = 'native')
               )
             )
           ),
           'ipam', jsonb_build_object(
             'prefixes', jsonb_build_object(
               'total', (SELECT count(*)::text FROM network_prefixes p WHERE $1::uuid IS NULL OR p.site_id = $1::uuid),
               'active', (SELECT count(*)::text FROM network_prefixes p WHERE ($1::uuid IS NULL OR p.site_id = $1::uuid) AND p.retired_at IS NULL),
               'retired', (SELECT count(*)::text FROM network_prefixes p WHERE ($1::uuid IS NULL OR p.site_id = $1::uuid) AND p.retired_at IS NOT NULL)
             ),
             'ipAddresses', jsonb_build_object(
               'total', (SELECT count(*)::text FROM ip_addresses ip WHERE $1::uuid IS NULL OR ip.site_id = $1::uuid),
               'assigned', (SELECT count(*)::text FROM ip_addresses ip WHERE ($1::uuid IS NULL OR ip.site_id = $1::uuid) AND EXISTS (
                 SELECT 1 FROM interface_ip_assignments a WHERE a.site_id = ip.site_id AND a.ip_address_id = ip.id AND a.released_at IS NULL
               )),
               'unassigned', (SELECT count(*)::text FROM ip_addresses ip WHERE ($1::uuid IS NULL OR ip.site_id = $1::uuid) AND NOT EXISTS (
                 SELECT 1 FROM interface_ip_assignments a WHERE a.site_id = ip.site_id AND a.ip_address_id = ip.id AND a.released_at IS NULL
               ))
             )
           ),
           'racks', jsonb_build_object(
             'total', (SELECT count(*)::text FROM racks r WHERE $1::uuid IS NULL OR r.site_id = $1::uuid),
             'totalCapacityUnits', (SELECT COALESCE(sum(r.capacity_units::bigint), 0)::text FROM racks r WHERE $1::uuid IS NULL OR r.site_id = $1::uuid),
             'occupiedUnits', (SELECT COALESCE(sum(p.end_unit::bigint - p.start_unit::bigint + 1), 0)::text
               FROM rack_placements p WHERE ($1::uuid IS NULL OR p.site_id = $1::uuid)
                 AND p.occupied_from <= reference_time.generated_at
                 AND (p.occupied_to IS NULL OR p.occupied_to > reference_time.generated_at)),
             'availableUnits', (
               (SELECT COALESCE(sum(r.capacity_units::bigint), 0) FROM racks r WHERE $1::uuid IS NULL OR r.site_id = $1::uuid)
               - (SELECT COALESCE(sum(p.end_unit::bigint - p.start_unit::bigint + 1), 0)
                  FROM rack_placements p WHERE ($1::uuid IS NULL OR p.site_id = $1::uuid)
                    AND p.occupied_from <= reference_time.generated_at
                    AND (p.occupied_to IS NULL OR p.occupied_to > reference_time.generated_at))
             )::text
           ),
           'connections', jsonb_build_object(
             'physical', jsonb_build_object(
               'total', (SELECT count(*)::text FROM connections c WHERE c.connection_type = 'physical'
                 AND ($1::uuid IS NULL OR EXISTS (
                   SELECT 1 FROM connection_endpoints e JOIN interfaces i ON i.id = e.interface_id
                   WHERE e.connection_id = c.id AND i.site_id = $1::uuid
                 ))),
               'notEnded', (SELECT count(*)::text FROM connections c WHERE c.connection_type = 'physical' AND c.ended_at IS NULL
                 AND ($1::uuid IS NULL OR EXISTS (
                   SELECT 1 FROM connection_endpoints e JOIN interfaces i ON i.id = e.interface_id
                   WHERE e.connection_id = c.id AND i.site_id = $1::uuid
                 ))),
               'ended', (SELECT count(*)::text FROM connections c WHERE c.connection_type = 'physical' AND c.ended_at IS NOT NULL
                 AND ($1::uuid IS NULL OR EXISTS (
                   SELECT 1 FROM connection_endpoints e JOIN interfaces i ON i.id = e.interface_id
                   WHERE e.connection_id = c.id AND i.site_id = $1::uuid
                 )))
             ),
             'logical', jsonb_build_object(
               'total', (SELECT count(*)::text FROM connections c WHERE c.connection_type = 'logical' AND $1::uuid IS NULL),
               'notEnded', (SELECT count(*)::text FROM connections c WHERE c.connection_type = 'logical' AND c.ended_at IS NULL AND $1::uuid IS NULL),
               'ended', (SELECT count(*)::text FROM connections c WHERE c.connection_type = 'logical' AND c.ended_at IS NOT NULL AND $1::uuid IS NULL)
             )
           )
         ) AS dashboard
       FROM reference_time CROSS JOIN selected_site`,
      values,
    )
    return result.rows[0]
  }

  async function getReport(report, query) {
    const result = await buildReport(repository, report, query)
    return result
  }

  return Object.freeze({ getDashboardSummary, getReport })
}
