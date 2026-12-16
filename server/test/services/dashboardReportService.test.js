import assert from 'node:assert/strict'
import test from 'node:test'
import { createDashboardReportService } from '../../src/services/dashboardReportService.js'

const siteId = '00000000-0000-4000-8000-000000000001'

test('preserves aggregate precision and maps rows to the report envelope payload shape', async () => {
  const service = createDashboardReportService({
    readOnlyTransaction: (operation) => operation({
      async query() {
        return {
          rows: [{
            items: [{
              id: 'id-1',
              membershipCounts: {
                total: '9007199254740992',
                access: '3',
                tagged: '0',
                native: '0',
              },
            }],
            total: '9007199254740992',
          }],
        }
      },
    }),
  })

  const result = await service.getReport('vlans', { limit: 50, offset: 0 })
  assert.deepEqual(result, {
    vlans: [{
      id: 'id-1',
      membershipCounts: {
        total: '9007199254740992',
        access: 3,
        tagged: 0,
        native: 0,
      },
    }],
    pagination: { limit: 50, offset: 0, total: '9007199254740992' },
  })
})

test('returns not-found for missing related filters, but empty rows for existing resources', async () => {
  const service = createDashboardReportService({
    readOnlyTransaction: (operation) => operation({
      async query() {
        return {
          rows: [{
            items: [],
            total: '0',
            siteId_exists: false,
          }],
        }
      },
    }),
  })
  await assert.rejects(service.getReport('devices', {
    siteId,
    limit: 50,
    offset: 0,
  }), { statusCode: 404, code: 'SITE_NOT_FOUND' })

  const emptyService = createDashboardReportService({
    readOnlyTransaction: (operation) => operation({
      async query() {
        return { rows: [{ items: [], total: '0', siteId_exists: true }] }
      },
    }),
  })
  assert.deepEqual(await emptyService.getReport('devices', {
    siteId,
    limit: 50,
    offset: 0,
  }), {
    devices: [],
    pagination: { limit: 50, offset: 0, total: 0 },
  })
})

test('returns dashboard calculations and reports the referenced Site not found', async () => {
  const service = createDashboardReportService({
    readOnlyTransaction: (operation) => operation({
      async query() {
        return {
          rows: [{
            dashboard: {
              sites: { total: '2', active: '1', inactive: '1' },
              racks: { totalCapacityUnits: '50', occupiedUnits: '10', availableUnits: '40' },
            },
            site_exists: true,
          }],
        }
      },
    }),
  })
  const result = await service.getDashboardSummary({ siteId: null })
  assert.deepEqual(result, {
    sites: { total: 2, active: 1, inactive: 1 },
    racks: { totalCapacityUnits: 50, occupiedUnits: 10, availableUnits: 40 },
  })

  const missingSite = createDashboardReportService({
    readOnlyTransaction: (operation) => operation({
      async query() { return { rows: [{ dashboard: {}, site_exists: false }] } },
    }),
  })
  await assert.rejects(missingSite.getDashboardSummary({ siteId }), {
    statusCode: 404,
    code: 'SITE_NOT_FOUND',
  })
})

test('preserves exact positive and negative Rack availability in reports and Dashboard', async () => {
  const readOnlyTransaction = (operation) => operation({
    async query() {
      return {
        rows: [{
          items: [
            {
              id: 'positive-rack',
              capacityUnits: 20,
              occupiedUnits: '3',
              availableUnits: '17',
            },
            {
              id: 'non-positive-rack',
              capacityUnits: -7,
              occupiedUnits: '0',
              availableUnits: '-7',
            },
          ],
          total: '2',
          as_of: '2026-11-14T12:30:00.123456Z',
        }],
      }
    },
  })
  const service = createDashboardReportService({ readOnlyTransaction })
  const report = await service.getReport('racks', { limit: 50, offset: 0 })
  assert.deepEqual(report.racks.map(({ occupiedUnits, availableUnits }) => ({
    occupiedUnits,
    availableUnits,
  })), [
    { occupiedUnits: 3, availableUnits: 17 },
    { occupiedUnits: 0, availableUnits: -7 },
  ])
  assert.equal(report.racks[1].capacityUnits, -7)

  const dashboardService = createDashboardReportService({
    readOnlyTransaction: (operation) => operation({
      async query() {
        return {
          rows: [{
            dashboard: {
              racks: {
                total: '1',
                totalCapacityUnits: '-7',
                occupiedUnits: '0',
                availableUnits: '-7',
              },
              generatedAt: '2026-11-14T12:30:00.123456Z',
            },
            site_exists: true,
          }],
        }
      },
    }),
  })
  const dashboard = await dashboardService.getDashboardSummary({ siteId: null })
  assert.deepEqual(dashboard.racks, {
    total: 1,
    totalCapacityUnits: -7,
    occupiedUnits: 0,
    availableUnits: -7,
  })
})

test('preserves exact sub-millisecond caller and database asOf strings in report responses', async () => {
  const callerAsOf = '2026-11-14T12:30:00.123456+03:30'
  const databaseAsOf = '2026-11-14T09:00:00.654321Z'
  for (const reportName of ['racks', 'placements']) {
    for (const asOf of [callerAsOf, undefined]) {
      const readOnlyTransaction = (operation) => operation({
        async query() {
          return {
            rows: [{
              items: [],
              total: '0',
              as_of: asOf === undefined ? databaseAsOf : asOf,
            }],
          }
        },
      })
      const service = createDashboardReportService({ readOnlyTransaction })
      const result = await service.getReport(reportName, {
        limit: 50,
        offset: 0,
        ...(asOf === undefined ? {} : { asOf }),
      })
      assert.equal(result.asOf, asOf === undefined ? databaseAsOf : callerAsOf)
      assert.equal(JSON.parse(JSON.stringify(result)).asOf, result.asOf)
    }
  }
})
