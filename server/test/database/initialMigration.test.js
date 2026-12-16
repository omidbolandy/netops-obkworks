import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const migrationUrl = new URL(
  '../../src/database/migrations/20261111190000_create_initial_v1_schema.sql',
  import.meta.url,
)
const migration = await readFile(migrationUrl, 'utf8')
const upSection = migration.split('-- migrate:down')[0]
const downSection = migration.split('-- migrate:down')[1]

function compact(sql) {
  return sql.replace(/\s+/g, ' ').trim().toLowerCase()
}

test('defines exactly the 19 retained successor relations and no excluded Monitoring relations', () => {
  const expected = [
    'sites',
    'device_types',
    'devices',
    'interfaces',
    'connections',
    'connection_endpoints',
    'active_physical_connection_claims',
    'racks',
    'rack_placements',
    'network_prefixes',
    'ip_addresses',
    'interface_ip_assignments',
    'vlans',
    'interface_vlan_memberships',
    'roles',
    'users',
    'user_credentials',
    'user_sessions',
    'audit_logs',
  ]
  const actual = [...upSection.matchAll(/CREATE TABLE\s+([a-z_]+)/gi)].map((match) =>
    match[1].toLowerCase(),
  )

  assert.deepEqual([...actual].sort(), [...expected].sort())
  assert.equal(actual.length, 19)
  assert.doesNotMatch(upSection, /\b(services|monitoring_checks|check_results|metric_samples|alert_events)\b/i)
  assert.match(upSection, /CREATE EXTENSION IF NOT EXISTS btree_gist/i)
  assert.doesNotMatch(downSection, /DROP EXTENSION.*btree_gist/i)
})

test('includes the approved ownership, canonical email, session digest, and integrity catalogs', () => {
  const sql = compact(upSection)

  assert.match(sql, /unique index uq_users_email_canonical on users \(lower\(btrim\(email\)\)\)/)
  assert.match(sql, /token_digest bytea not null/)
  assert.match(sql, /octet_length\(token_digest\) = 32/)
  assert.match(sql, /unique \(token_digest\)/)
  assert.equal((upSection.match(/CONSTRAINT fk_/gi) || []).length, 23)
  assert.match(sql, /foreign key \(site_id, device_id\) references devices \(site_id, id\)/)
  assert.match(sql, /foreign key \(site_id, parent_prefix_id\) references network_prefixes \(site_id, id\)/)
  assert.match(sql, /foreign key \(site_id, ip_address_id\) references ip_addresses \(site_id, id\)/)
})

test('encodes the selected VLAN compatibility branches and validates both mutation sides', () => {
  const sql = compact(upSection)

  assert.ok(sql.includes('v_mode is null or not ('))
  assert.ok(sql.includes("(v_mode = 'access' and m.membership_mode = 'access')"))
  assert.ok(sql.includes("(v_mode = 'trunk' and m.membership_mode in ('tagged', 'native'))"))
  assert.match(sql, /before insert or update or delete on interfaces[\s\S]*?execute function lock_integrity_mutations\(\)/)
  assert.match(sql, /before insert or update or delete on interface_vlan_memberships[\s\S]*?execute function lock_integrity_mutations\(\)/)
  assert.match(sql, /create constraint trigger interfaces_vlan_compatibility[\s\S]*?deferrable initially deferred/)
  assert.match(sql, /create constraint trigger memberships_vlan_compatibility[\s\S]*?deferrable initially deferred/)
  assert.match(sql, /where membership_mode = 'access'/)
  assert.match(sql, /where membership_mode = 'native'/)
  assert.match(
    sql,
    /constraint uq_interface_vlan_memberships_interface_vlan unique \(interface_id, vlan_id\)/,
  )
})

test('validates active Connection claims, endpoint roles, and transaction-safe transitions', () => {
  const sql = compact(upSection)

  assert.match(sql, /v_endpoint_count <> 2 or v_distinct_endpoint_count <> 2/)
  assert.match(sql, /endpoint_role = 'a'/)
  assert.match(sql, /endpoint_role = 'b'/)
  assert.match(sql, /if v_ended_at is null then if v_claim_count <> 2/)
  assert.match(sql, /elsif v_claim_count <> 0 then/)
  assert.match(sql, /create unique index|unique \(interface_id\)/)
  assert.match(sql, /before insert or update or delete on connections[\s\S]*?execute function lock_integrity_mutations\(\)/)
  assert.match(sql, /before insert or update or delete on connection_endpoints[\s\S]*?execute function lock_integrity_mutations\(\)/)
  assert.match(sql, /before insert or update or delete on active_physical_connection_claims[\s\S]*?execute function lock_integrity_mutations\(\)/)
  assert.match(sql, /create constraint trigger claims_integrity[\s\S]*?deferrable initially deferred/)
})

test('validates Prefix hierarchy, containment, cycle prevention, and hierarchy-aware overlap', () => {
  const sql = compact(upSection)

  assert.match(sql, /parent\.prefix >> child\.prefix/)
  assert.match(sql, /with recursive ancestry/)
  assert.match(sql, /p\.id = any\(a\.path\)/)
  assert.match(sql, /a\.prefix && b\.prefix/)
  assert.match(sql, /exists \(select 1 from ancestors x where x\.descendant_id = a\.id and x\.ancestor_id = b\.id\)/)
  assert.match(sql, /create trigger network_prefixes_integrity_lock[\s\S]*?execute function lock_integrity_mutations\(\)/)
  assert.match(sql, /create trigger ip_addresses_prefix_integrity_lock[\s\S]*?execute function lock_integrity_mutations\(\)/)
  assert.match(sql, /create constraint trigger network_prefixes_integrity[\s\S]*?deferrable initially deferred/)
  assert.match(sql, /create constraint trigger ip_addresses_prefix_integrity[\s\S]*?deferrable initially deferred/)
  const exclusions = [...sql.matchAll(/exclude using gist/g)]
  assert.equal(exclusions.length, 1)
  assert.ok(sql.slice(exclusions[0].index, exclusions[0].index + 200).includes('rack_id with ='))
})

test('uses the Rack exclusion semantics and deferred capacity validation', () => {
  const sql = compact(upSection)

  assert.match(sql, /rack_id with =, int8range\(start_unit::bigint, end_unit::bigint, '\[\]'\) with &&, tstzrange\(occupied_from, occupied_to, '\[\)'\) with &&/)
  assert.match(sql, /end_unit > v_capacity/)
  assert.match(sql, /create constraint trigger racks_capacity_integrity[\s\S]*?deferrable initially deferred/)
  assert.match(sql, /create constraint trigger placements_capacity_integrity[\s\S]*?deferrable initially deferred/)
  assert.match(sql, /before insert or update or delete on racks[\s\S]*?execute function lock_integrity_mutations\(\)/)
  assert.match(sql, /before insert or update or delete on rack_placements[\s\S]*?execute function lock_integrity_mutations\(\)/)
})

test('provides a dbmate down section that drops all retained relations', () => {
  assert.ok(downSection)
  for (const relation of [
    'sites',
    'device_types',
    'devices',
    'interfaces',
    'connections',
    'connection_endpoints',
    'active_physical_connection_claims',
    'racks',
    'rack_placements',
    'network_prefixes',
    'ip_addresses',
    'interface_ip_assignments',
    'vlans',
    'interface_vlan_memberships',
    'roles',
    'users',
    'user_credentials',
    'user_sessions',
    'audit_logs',
  ]) {
    assert.match(downSection, new RegExp(`DROP TABLE ${relation};`, 'i'))
  }
})

test('requires READ COMMITTED and acquires the advisory lock in mutation statement triggers', () => {
  const sql = compact(upSection)

  assert.match(sql, /current_setting\('transaction_isolation'\) <> 'read committed'/)
  assert.match(sql, /raise exception 'integrity-sensitive writes require read committed isolation'/)
  assert.match(sql, /raise exception 'credential integrity writes require read committed isolation'/)
  assert.match(sql, /perform pg_advisory_xact_lock\(2147483000, 17001\)/)
  for (const table of [
    'interfaces',
    'interface_vlan_memberships',
    'connections',
    'connection_endpoints',
    'active_physical_connection_claims',
    'network_prefixes',
    'ip_addresses',
    'racks',
    'rack_placements',
  ]) {
    assert.ok(
      sql.includes(
        `before insert or update or delete on ${table} for each statement execute function lock_integrity_mutations()`,
      ),
      `expected a pre-mutation advisory-lock trigger on ${table}`,
    )
  }
})

test('blocks permanent Connection and Prefix deletion, including TRUNCATE paths', () => {
  const sql = compact(upSection)

  assert.match(sql, /create trigger connections_no_delete before delete on connections/)
  assert.match(sql, /create trigger connections_no_truncate before truncate on connections/)
  assert.match(sql, /create trigger network_prefixes_no_delete before delete on network_prefixes/)
  assert.match(sql, /create trigger network_prefixes_no_truncate before truncate on network_prefixes/)
  assert.match(sql, /connection history cannot be permanently deleted/)
  assert.match(sql, /prefix history cannot be permanently deleted/)
})

test('blocks Credential TRUNCATE and revokes PUBLIC TRUNCATE on both User relations', () => {
  const sql = compact(upSection)

  assert.match(sql, /create trigger credentials_no_truncate before truncate on user_credentials/)
  assert.match(sql, /user credentials cannot be truncated/)
  assert.match(sql, /revoke truncate on users, user_credentials from public/)
})

test('requires host masks and keeps Site-scoped host uniqueness', () => {
  const sql = compact(upSection)

  assert.match(sql, /check \( \(family\(address\) = 4 and masklen\(address\) = 32\) or \(family\(address\) = 6 and masklen\(address\) = 128\) \)/)
  assert.match(sql, /unique \(site_id, address\)/)
})

function isValidVlanConfiguration(mode, memberships) {
  if (mode === null) return memberships.length === 0
  if (mode === 'access') {
    return memberships.length <= 1 && memberships.every((item) => item === 'access')
  }
  if (mode === 'trunk') {
    return memberships.filter((item) => item === 'native').length <= 1
      && memberships.every((item) => item === 'tagged' || item === 'native')
  }
  return false
}

test('VLAN compatibility examples cover allowed and rejected combinations (contract model only)', () => {
  assert.ok(isValidVlanConfiguration('access', []))
  assert.ok(isValidVlanConfiguration('access', ['access']))
  assert.ok(isValidVlanConfiguration('trunk', ['tagged', 'tagged']))
  assert.ok(isValidVlanConfiguration('trunk', ['tagged', 'native']))
  assert.ok(isValidVlanConfiguration('trunk', []))
  assert.ok(isValidVlanConfiguration(null, []))
  assert.ok(!isValidVlanConfiguration(null, ['tagged']))
  assert.ok(!isValidVlanConfiguration('access', ['tagged']))
  assert.ok(!isValidVlanConfiguration('access', ['access', 'access']))
  assert.ok(!isValidVlanConfiguration('trunk', ['access']))
  assert.ok(!isValidVlanConfiguration('trunk', ['native', 'native']))
  assert.ok(!isValidVlanConfiguration('other', []))
})

function isValidConnection({ type, ended, endpoints, claims }) {
  if (type === 'logical') return endpoints.length === 0 && claims.length === 0
  if (type !== 'physical') return false
  const roles = endpoints.map((endpoint) => endpoint.role).sort().join(',')
  if (roles !== 'A,B' || endpoints[0].interfaceId === endpoints[1].interfaceId) return false
  if (ended) return claims.length === 0
  return claims.length === 2 && endpoints.every((endpoint) =>
    claims.some((claim) => claim.role === endpoint.role && claim.interfaceId === endpoint.interfaceId))
}

test('Connection examples cover matching claims, conflicts, and historical states (contract model only)', () => {
  const endpoints = [
    { role: 'A', interfaceId: 'if-a' },
    { role: 'B', interfaceId: 'if-b' },
  ]
  const claims = endpoints.map(({ role, interfaceId }) => ({ role, interfaceId }))

  assert.ok(isValidConnection({ type: 'physical', ended: false, endpoints, claims }))
  assert.ok(isValidConnection({ type: 'physical', ended: true, endpoints, claims: [] }))
  assert.ok(isValidConnection({ type: 'logical', ended: false, endpoints: [], claims: [] }))
  assert.ok(!isValidConnection({ type: 'physical', ended: false, endpoints, claims: [claims[0]] }))
  assert.ok(!isValidConnection({
    type: 'physical',
    ended: false,
    endpoints,
    claims: [claims[0], { role: 'B', interfaceId: 'if-other' }],
  }))
  assert.ok(!isValidConnection({
    type: 'physical',
    ended: false,
    endpoints: [endpoints[0], { role: 'B', interfaceId: 'if-a' }],
    claims,
  }))
  assert.ok(!isValidConnection({ type: 'physical', ended: true, endpoints, claims }))
  assert.ok(!isValidConnection({ type: 'logical', ended: false, endpoints, claims }))
})

function parseIpv4Cidr(value) {
  const [address, prefixLengthText] = value.split('/')
  const octets = address.split('.').map(Number)
  const prefixLength = Number(prefixLengthText)
  if (octets.length !== 4 || octets.some((part) => part < 0 || part > 255)
      || prefixLength < 0 || prefixLength > 32) {
    throw new TypeError('Invalid IPv4 CIDR in contract case')
  }
  const numeric = octets.reduce((result, part) => (result << 8n) | BigInt(part), 0n)
  const hostBits = 32n - BigInt(prefixLength)
  const network = (numeric >> hostBits) << hostBits
  return { network, prefixLength }
}

function cidrOverlaps(leftText, rightText) {
  const left = parseIpv4Cidr(leftText)
  const right = parseIpv4Cidr(rightText)
  const commonLength = Math.min(left.prefixLength, right.prefixLength)
  const hostBits = 32n - BigInt(commonLength)
  return (left.network >> hostBits) === (right.network >> hostBits)
}

function strictlyContains(parentText, childText) {
  const parent = parseIpv4Cidr(parentText)
  const child = parseIpv4Cidr(childText)
  return parent.prefixLength < child.prefixLength
    && cidrOverlaps(parentText, childText)
}

function hasPrefixCycle(rows) {
  const byId = new Map(rows.map((row) => [row.id, row]))
  for (const row of rows) {
    const visited = new Set([row.id])
    let parentId = row.parentId
    while (parentId) {
      if (visited.has(parentId)) return true
      visited.add(parentId)
      parentId = byId.get(parentId)?.parentId
    }
  }
  return false
}

function isValidPrefixSet(rows) {
  const current = new Map(rows.filter((row) => row.retired !== true).map((row) => [row.id, row]))
  if (hasPrefixCycle([...current.values()])) return false

  for (const row of current.values()) {
    if (row.parentId) {
      const parent = current.get(row.parentId)
      if (!parent || parent.siteId !== row.siteId || !strictlyContains(parent.cidr, row.cidr)) return false
    }

    const visited = new Set([row.id])
    let parentId = row.parentId
    while (parentId) {
      if (visited.has(parentId)) return false
      visited.add(parentId)
      parentId = current.get(parentId)?.parentId
    }
  }

  const values = [...current.values()]
  for (let leftIndex = 0; leftIndex < values.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < values.length; rightIndex += 1) {
      const left = values[leftIndex]
      const right = values[rightIndex]
      if (left.siteId !== right.siteId || !cidrOverlaps(left.cidr, right.cidr)) continue
      const leftAncestors = new Set()
      let ancestorId = left.parentId
      while (ancestorId) {
        leftAncestors.add(ancestorId)
        ancestorId = current.get(ancestorId)?.parentId
      }
      let rightAncestorId = right.parentId
      let related = leftAncestors.has(right.id)
      while (rightAncestorId) {
        if (rightAncestorId === left.id) related = true
        rightAncestorId = current.get(rightAncestorId)?.parentId
      }
      if (!related) return false
    }
  }

  return true
}

test('Prefix examples distinguish valid hierarchy, unrelated overlap, and cycles (contract model only)', () => {
  assert.ok(isValidPrefixSet([
    { id: 'parent', siteId: 's1', cidr: '10.0.0.0/8' },
    { id: 'child', siteId: 's1', parentId: 'parent', cidr: '10.1.0.0/16' },
    { id: 'grandchild', siteId: 's1', parentId: 'child', cidr: '10.1.2.0/24' },
    { id: 'other-site', siteId: 's2', cidr: '10.0.0.0/8' },
  ]))
  assert.ok(isValidPrefixSet([
    { id: 'parent', siteId: 's1', cidr: '10.0.0.0/8' },
    { id: 'retired', siteId: 's1', cidr: '10.0.0.0/8', retired: true },
  ]))
  assert.ok(!isValidPrefixSet([
    { id: 'left', siteId: 's1', cidr: '10.0.0.0/8' },
    { id: 'right', siteId: 's1', cidr: '10.1.0.0/16' },
  ]))
  assert.ok(!isValidPrefixSet([
    { id: 'parent', siteId: 's1', cidr: '10.0.0.0/8' },
    { id: 'child', siteId: 's1', parentId: 'parent', cidr: '192.168.0.0/16' },
  ]))
  const cycle = [
    { id: 'a', siteId: 's1', parentId: 'b', cidr: '10.0.0.0/8' },
    { id: 'b', siteId: 's1', parentId: 'a', cidr: '10.1.0.0/16' },
  ]
  assert.ok(hasPrefixCycle(cycle))
  assert.ok(!isValidPrefixSet(cycle))
  assert.ok(!isValidPrefixSet([
    { id: 'parent', siteId: 's1', cidr: '10.0.0.0/8' },
    { id: 'child', siteId: 's2', parentId: 'parent', cidr: '10.1.0.0/16' },
  ]))
})

function rackPlacementsConflict(left, right) {
  const sameRack = left.rackId === right.rackId
  const unitsOverlap = left.start <= right.end && right.start <= left.end
  const leftEnd = left.endTime ?? Number.POSITIVE_INFINITY
  const rightEnd = right.endTime ?? Number.POSITIVE_INFINITY
  const timesOverlap = left.startTime < rightEnd && right.startTime < leftEnd
  return sameRack && unitsOverlap && timesOverlap
}

test('Rack examples follow inclusive unit and half-open time overlap semantics (contract model only)', () => {
  const base = { rackId: 'r1', start: 1, end: 4, startTime: 0, endTime: 10 }

  assert.ok(rackPlacementsConflict(base, { ...base, start: 4, end: 8, startTime: 9, endTime: 20 }))
  assert.ok(!rackPlacementsConflict(base, { ...base, start: 5, end: 8 }))
  assert.ok(!rackPlacementsConflict(base, { ...base, startTime: 10, endTime: 20 }))
  assert.ok(rackPlacementsConflict(
    { ...base, endTime: null },
    { ...base, startTime: 100, endTime: 120 },
  ))
  assert.ok(!rackPlacementsConflict(base, { ...base, rackId: 'r2' }))
})

function isHostMask(address) {
  const isIpv6 = address.includes(':')
  const prefixLength = Number(address.slice(address.lastIndexOf('/') + 1))
  return prefixLength === (isIpv6 ? 128 : 32)
}

test('host-address examples accept only full-width IPv4 and IPv6 masks (contract model only)', () => {
  assert.ok(isHostMask('192.0.2.1/32'))
  assert.ok(isHostMask('2001:db8::1/128'))
  assert.ok(!isHostMask('192.0.2.1/24'))
  assert.ok(!isHostMask('2001:db8::1/64'))
})
