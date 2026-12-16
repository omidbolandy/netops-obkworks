import { withReadOnlyTransaction } from '../database/connection.js'
import { createDashboardReportRepository } from '../repositories/dashboardReportRepository.js'
import { AppError } from '../utils/AppError.js'

const AGGREGATE_INTEGER_FIELDS = new Set([
  'total',
  'active',
  'inactive',
  'maintenance',
  'administrativeEnabled',
  'administrativeDisabled',
  'access',
  'tagged',
  'native',
  'retired',
  'assigned',
  'unassigned',
  'totalCapacityUnits',
  'occupiedUnits',
  'availableUnits',
  'notEnded',
  'ended',
])

const RELATED_NOT_FOUND = Object.freeze({
  siteId: ['SITE_NOT_FOUND', 'Site was not found'],
  deviceTypeId: ['DEVICE_TYPE_NOT_FOUND', 'Device Type was not found'],
  deviceId: ['DEVICE_NOT_FOUND', 'Device was not found'],
  prefixId: ['NETWORK_PREFIX_NOT_FOUND', 'Network Prefix was not found'],
  rackId: ['RACK_NOT_FOUND', 'Rack was not found'],
})

const REPORT_COLLECTIONS = Object.freeze({
  sites: 'sites',
  devices: 'devices',
  interfaces: 'interfaces',
  vlans: 'vlans',
  prefixes: 'networkPrefixes',
  addresses: 'ipAddresses',
  racks: 'racks',
  placements: 'rackPlacements',
  connections: 'connections',
})

function exactInteger(value) {
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return value
  const integer = BigInt(value)
  if (
    integer >= BigInt(Number.MIN_SAFE_INTEGER)
    && integer <= BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    return Number(integer)
  }
  return integer.toString(10)
}

function serializeAggregates(value, key = '') {
  if (Array.isArray(value)) return value.map((item) => serializeAggregates(item))
  if (!value || typeof value !== 'object') {
    return AGGREGATE_INTEGER_FIELDS.has(key) ? exactInteger(value) : value
  }
  return Object.fromEntries(
    Object.entries(value).map(([field, child]) => [
      field,
      serializeAggregates(child, field),
    ]),
  )
}

function raiseMissingFilter(result) {
  for (const [field, [code, message]] of Object.entries(RELATED_NOT_FOUND)) {
    if (result[`${field}_exists`] === false) {
      throw new AppError(message, { statusCode: 404, code })
    }
  }
}

export function createDashboardReportService({
  readOnlyTransaction = withReadOnlyTransaction,
} = {}) {
  async function getDashboardSummary(query) {
    const row = await readOnlyTransaction((transaction) =>
      createDashboardReportRepository(transaction).getDashboardSummary(query))
    if (query.siteId && !row.site_exists) {
      throw new AppError('Site was not found', {
        statusCode: 404,
        code: 'SITE_NOT_FOUND',
      })
    }
    return serializeAggregates(row.dashboard)
  }

  async function getReport(report, query) {
    const result = await readOnlyTransaction((transaction) =>
      createDashboardReportRepository(transaction).getReport(report, query))
    raiseMissingFilter(result)
    const pagination = {
      limit: query.limit,
      offset: query.offset,
      total: exactInteger(result.total),
    }
    const items = serializeAggregates(result.items)
    return {
      [REPORT_COLLECTIONS[report]]: items,
      ...(report === 'racks' || report === 'placements' ? { asOf: result.as_of } : {}),
      pagination,
    }
  }

  return Object.freeze({ getDashboardSummary, getReport })
}

export const dashboardReportService = createDashboardReportService()
