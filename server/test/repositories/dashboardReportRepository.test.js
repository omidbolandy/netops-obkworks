import assert from 'node:assert/strict'
import test from 'node:test'
import { createDashboardReportRepository } from '../../src/repositories/dashboardReportRepository.js'

function createClient(rows = [{ items: [], total: '0' }]) {
  const calls = []
  return {
    calls,
    client: {
      async query(text, values) {
        calls.push({ text, values })
        return { rows }
      },
    },
  }
}

const defaultQuery = { limit: 50, offset: 0 }

test('executes each report as one parameterized read-only statement with pagination totals', async () => {
  const reports = [
    'sites',
    'devices',
    'interfaces',
    'vlans',
    'prefixes',
    'addresses',
    'racks',
    'placements',
    'connections',
  ]
  for (const report of reports) {
    const { client, calls } = createClient()
    const repository = createDashboardReportRepository(client)
    await repository.getReport(report, defaultQuery)
    assert.equal(calls.length, 1, report)
    assert.match(calls[0].text, /source_rows AS MATERIALIZED/)
    assert.match(calls[0].text, /count\(\*\)::text AS total/)
    assert.match(calls[0].text, /LIMIT \$\d+::int[\s\S]*OFFSET \$\d+::bigint/)
    assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
    assert.deepEqual(calls[0].values.slice(-2), [50, 0])
  }
})

test('uses a single reference timestamp and schema-constrained Rack arithmetic', async () => {
  for (const report of ['racks', 'placements']) {
    const { client, calls } = createClient()
    const repository = createDashboardReportRepository(client)
    await repository.getReport(report, { ...defaultQuery, asOf: '2026-11-14T00:00:00Z' })
    assert.equal(calls.length, 1)
    assert.match(calls[0].text, /COALESCE\(\$1::timestamptz, statement_timestamp\(\)\) AS as_of/)
    assert.match(calls[0].text, /ref_time\.as_of/)
    assert.match(calls[0].text, /reference\.supplied_as_of/)
    assert.match(calls[0].text, /ref_time\.as_of_text AS as_of/)
    assert.deepEqual(calls[0].values[0], '2026-11-14T00:00:00Z')
  }

  const { client, calls } = createClient()
  await createDashboardReportRepository(client).getReport('racks', defaultQuery)
  assert.match(calls[0].text, /rack\.capacity_units - COALESCE\(occupancy\.units, 0\)/)
  assert.match(calls[0].text, /to_char\(reference\.as_of AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS\.US"Z"'\)/)
  assert.doesNotMatch(calls[0].text, /GREATEST|LEAST/i)
})

test('returns exact caller timestamp text while binding the same instant for both reports', async () => {
  const asOf = '2026-11-14T12:30:00.123456+03:30'
  for (const report of ['racks', 'placements']) {
    const { client, calls } = createClient([{
      items: [],
      total: '0',
      as_of: asOf,
    }])
    const result = await createDashboardReportRepository(client).getReport(report, {
      ...defaultQuery,
      asOf,
    })
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0].values, [asOf, 50, 0])
    assert.match(calls[0].text, /\$1::timestamptz/)
    assert.match(calls[0].text, /reference\.supplied_as_of/)
    assert.match(calls[0].text, /ref_time\.as_of_text AS as_of/)
    assert.equal(result.as_of, asOf)
    if (report === 'racks') {
      assert.match(calls[0].text, /placement\.occupied_from <= ref_time\.as_of/)
      assert.match(calls[0].text, /placement\.occupied_to > ref_time\.as_of/)
    } else {
      assert.match(calls[0].text, /placement\.occupied_from > ref_time\.as_of/)
      assert.match(calls[0].text, /placement\.occupied_to IS NULL OR placement\.occupied_to > ref_time\.as_of/)
    }
  }
})

test('formats default Rack and Placement asOf text losslessly in the same statement', async () => {
  const databaseAsOf = '2026-11-14T09:00:00.654321Z'
  for (const report of ['racks', 'placements']) {
    const { client, calls } = createClient([{
      items: [],
      total: '0',
      as_of: databaseAsOf,
    }])
    const result = await createDashboardReportRepository(client).getReport(report, defaultQuery)
    assert.equal(result.as_of, databaseAsOf)
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0].values, [null, 50, 0])
    assert.match(calls[0].text, /statement_timestamp\(\)/)
    assert.match(calls[0].text, /to_char\(reference\.as_of AT TIME ZONE 'UTC'/)
    assert.match(calls[0].text, /ref_time\.as_of_text AS as_of/)
  }
})

test('retains the established Rack Placement status interval boundaries', async () => {
  const cases = [
    ['scheduled', /placement\.occupied_from > ref_time\.as_of/],
    ['current', /placement\.occupied_from <= ref_time\.as_of[\s\S]*placement\.occupied_to > ref_time\.as_of/],
    ['ended', /placement\.occupied_to <= ref_time\.as_of/],
  ]
  for (const [placementStatus, expectedPredicate] of cases) {
    const { client, calls } = createClient()
    await createDashboardReportRepository(client).getReport('placements', {
      ...defaultQuery,
      asOf: '2026-11-14T12:30:00.123456Z',
      placementStatus,
    })
    assert.match(calls[0].text, expectedPredicate)
  }
})

test('keeps report cardinality and endpoint relationships in EXISTS or scalar aggregates', async () => {
  const { client, calls } = createClient()
  const repository = createDashboardReportRepository(client)
  await repository.getReport('connections', {
    ...defaultQuery,
    siteId: '00000000-0000-4000-8000-000000000001',
  })
  assert.match(calls[0].text, /connection\.connection_type = 'physical' AND EXISTS/)
  assert.match(calls[0].text, /AS "siteId_exists"/)
  assert.match(calls[0].text, /jsonb_agg\([\s\S]*ORDER BY endpoint\.endpoint_role ASC/)
  assert.deepEqual(calls[0].values.slice(0, 1), ['00000000-0000-4000-8000-000000000001'])

  const interfaces = createClient()
  await createDashboardReportRepository(interfaces.client).getReport('interfaces', {
    ...defaultQuery,
    membershipMode: 'tagged',
  })
  assert.match(interfaces.calls[0].text, /matching_membership\.membership_mode = \$1::text/)
  assert.match(interfaces.calls[0].text, /ORDER BY vlan\.vlan_number ASC, membership\.id ASC/)
})

test('Dashboard aggregates are separate, exact, and use one database timestamp', async () => {
  const { client, calls } = createClient([{ dashboard: {}, site_exists: true }])
  const repository = createDashboardReportRepository(client)
  await repository.getDashboardSummary({ siteId: null })
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /statement_timestamp\(\) AS generated_at/)
  assert.match(calls[0].text, /'availableUnits'[\s\S]*::text/)
  assert.match(calls[0].text, /sum\(r\.capacity_units::bigint\)[\s\S]*-\s*\(SELECT COALESCE\(sum\(p\.end_unit::bigint/)
  assert.match(calls[0].text, /count\(\*\)::text/)
  assert.match(calls[0].text, /EXISTS \([\s\S]*connection_endpoints/)
  assert.doesNotMatch(calls[0].text, /GREATEST|LEAST/i)
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('uses allowlisted deterministic sorting and binds every filter value', async () => {
  const { client, calls } = createClient()
  await createDashboardReportRepository(client).getReport('devices', {
    ...defaultQuery,
    siteId: '00000000-0000-4000-8000-000000000001',
    status: 'maintenance',
    sortBy: 'hostname',
    sortOrder: 'desc',
  })
  assert.match(calls[0].text, /ORDER BY sort_hostname DESC, id ASC/)
  assert.deepEqual(calls[0].values, [
    '00000000-0000-4000-8000-000000000001',
    'maintenance',
    50,
    0,
  ])
  assert.doesNotMatch(calls[0].text, /maintenance|00000000-0000-4000-8000-000000000001/)

  const invalid = createClient()
  await assert.rejects(
    createDashboardReportRepository(invalid.client).getReport('devices', {
      ...defaultQuery,
      sortBy: 'hostname DESC; SELECT 1',
    }),
    TypeError,
  )
  assert.equal(invalid.calls.length, 0)
})

test('constructs the contract-defined nested report properties without row-multiplying joins', async () => {
  const expectations = new Map([
    ['sites', ["'displayName'", "'timezone'", "'isActive'"]],
    ['devices', ["'deviceType'", "'serialNumber'", "'manufacturer'"]],
    ['interfaces', ["'vlanMemberships'", "'vlanNumber'", "'membershipMode'"]],
    ['vlans', ["'membershipCounts'", "'access'", "'tagged'", "'native'"]],
    ['prefixes', ["'parentPrefix'", "'retiredAt'", "'prefix'"]],
    ['addresses', ["'assignmentStatus'", "'interfaceId'", "'assignedAt'"]],
    ['racks', ["'occupiedUnits'", "'availableUnits'", "'capacityUnits'"]],
    ['placements', ["'statusAtAsOf'", "'rack'", "'device'"]],
    ['connections', ["'endpoints'", "'endpointRole'", "'connectionType'"]],
  ])
  for (const [report, fields] of expectations) {
    const { client, calls } = createClient()
    await createDashboardReportRepository(client).getReport(report, defaultQuery)
    for (const field of fields) assert.ok(calls[0].text.includes(field), `${report}: ${field}`)
  }

  const { client, calls } = createClient()
  await createDashboardReportRepository(client).getReport('addresses', defaultQuery)
  assert.match(calls[0].text, /assignment\.released_at IS NULL/)
  assert.match(calls[0].text, /LEFT JOIN interface_ip_assignments/)
  assert.match(calls[0].text, /source_rows AS MATERIALIZED/)
})
