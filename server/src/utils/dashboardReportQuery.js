import { AppError } from './AppError.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const ISO_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(Z|([+-])(\d{2}):(\d{2}))$/i
const COMMON_REPORT_QUERY = ['limit', 'offset', 'sortBy', 'sortOrder']

export const REPORT_QUERY_FIELDS = Object.freeze({
  dashboard: Object.freeze(['siteId']),
  sites: Object.freeze(['isActive', 'siteType', ...COMMON_REPORT_QUERY]),
  devices: Object.freeze(['siteId', 'deviceTypeId', 'status', ...COMMON_REPORT_QUERY]),
  interfaces: Object.freeze([
    'siteId',
    'deviceId',
    'administrativeStatus',
    'membershipMode',
    ...COMMON_REPORT_QUERY,
  ]),
  vlans: Object.freeze(['siteId', 'vlanNumber', ...COMMON_REPORT_QUERY]),
  prefixes: Object.freeze([
    'siteId',
    'retirementStatus',
    'addressFamily',
    ...COMMON_REPORT_QUERY,
  ]),
  addresses: Object.freeze([
    'siteId',
    'prefixId',
    'assignmentStatus',
    'addressFamily',
    ...COMMON_REPORT_QUERY,
  ]),
  racks: Object.freeze(['siteId', 'asOf', ...COMMON_REPORT_QUERY]),
  placements: Object.freeze([
    'siteId',
    'rackId',
    'deviceId',
    'placementStatus',
    'asOf',
    ...COMMON_REPORT_QUERY,
  ]),
  connections: Object.freeze([
    'siteId',
    'connectionType',
    'ended',
    ...COMMON_REPORT_QUERY,
  ]),
})

const SORT_FIELDS = Object.freeze({
  sites: ['code', 'displayName', 'siteType', 'isActive', 'createdAt', 'updatedAt', 'id'],
  devices: ['name', 'hostname', 'status', 'createdAt', 'updatedAt', 'id'],
  interfaces: ['name', 'administrativeStatus', 'vlanMode', 'createdAt', 'updatedAt', 'id'],
  vlans: ['vlanNumber', 'name', 'createdAt', 'updatedAt', 'id'],
  prefixes: ['prefix', 'retiredAt', 'createdAt', 'updatedAt', 'id'],
  addresses: ['address', 'createdAt', 'updatedAt', 'id'],
  racks: ['code', 'name', 'capacityUnits', 'location', 'createdAt', 'updatedAt', 'id'],
  placements: ['occupiedFrom', 'occupiedTo', 'startUnit', 'endUnit', 'rackId', 'deviceId', 'id'],
  connections: ['createdAt', 'endedAt', 'connectionType', 'id'],
})

function issue(field, message) {
  return { field, message }
}

function unknownQueryError(parameter) {
  return new AppError('Request contains an unsupported query parameter', {
    statusCode: 400,
    code: 'UNKNOWN_QUERY_PARAMETER',
    details: { parameter },
  })
}

function parseIsoTimestamp(value) {
  if (typeof value !== 'string') return false
  const match = ISO_TIMESTAMP_PATTERN.exec(value)
  if (!match || Number.isNaN(Date.parse(value))) return false
  const [, yearText, monthText, dayText, hourText, minuteText, secondText,
    , , offsetHourText, offsetMinuteText] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  const hour = Number(hourText)
  const minute = Number(minuteText)
  const second = Number(secondText)
  const offsetHour = Number(offsetHourText ?? 0)
  const offsetMinute = Number(offsetMinuteText ?? 0)
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  if (
    year < 1 || !daysInMonth || day < 1 || day > daysInMonth
    || hour > 23 || minute > 59 || second > 59
    || offsetHour > 15 || offsetMinute > 59
  ) return false
  return true
}

export function validateDashboardReportQuery(type, query) {
  if (!Object.hasOwn(REPORT_QUERY_FIELDS, type)) {
    throw new TypeError(`Unknown report query type: ${type}`)
  }
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    return { value: undefined, issues: [issue('query', 'Must be an object')] }
  }

  const allowed = new Set(REPORT_QUERY_FIELDS[type])
  const unknown = Object.keys(query).find((key) => !allowed.has(key))
  if (unknown) throw unknownQueryError(unknown)

  const issues = []
  const normalized = {}
  const uuidFields = ['siteId', 'deviceTypeId', 'deviceId', 'prefixId', 'rackId']

  for (const [field, value] of Object.entries(query)) {
    if (Array.isArray(value) || typeof value !== 'string') {
      issues.push(issue(field, 'Must be supplied exactly once as a string'))
      continue
    }

    if (uuidFields.includes(field)) {
      if (!UUID_PATTERN.test(value)) issues.push(issue(field, 'Must be a valid UUID'))
      else normalized[field] = value.toLowerCase()
      continue
    }
    if (field === 'asOf') {
      if (!parseIsoTimestamp(value)) {
        issues.push(issue(field, 'Must be an ISO-8601 timestamp with an explicit timezone'))
      } else {
        normalized[field] = value
      }
      continue
    }
    if (field === 'limit' || field === 'offset' || field === 'vlanNumber') {
      if (!/^(0|[1-9]\d*)$/.test(value)) {
        issues.push(issue(field, 'Must be an integer'))
        continue
      }
      const number = Number(value)
      if (!Number.isSafeInteger(number)) {
        issues.push(issue(field, 'Must be a safe integer'))
      } else if (field === 'limit' && (number < 1 || number > 100)) {
        issues.push(issue(field, 'Must be between 1 and 100'))
      } else if (field === 'offset' && number < 0) {
        issues.push(issue(field, 'Must be non-negative'))
      } else if (field === 'vlanNumber' && (number < 1 || number > 4094)) {
        issues.push(issue(field, 'Must be between 1 and 4094'))
      } else {
        normalized[field] = number
      }
      continue
    }

    const enumValues = {
      isActive: ['active', 'inactive', 'all'],
      status: ['active', 'inactive', 'maintenance'],
      administrativeStatus: ['enabled', 'disabled'],
      membershipMode: ['access', 'tagged', 'native'],
      retirementStatus: ['active', 'retired', 'all'],
      assignmentStatus: ['assigned', 'unassigned', 'all'],
      addressFamily: ['ipv4', 'ipv6'],
      placementStatus: ['scheduled', 'current', 'ended', 'all'],
      connectionType: ['physical', 'logical'],
      sortOrder: ['asc', 'desc'],
    }[field]
    if (enumValues) {
      if (!enumValues.includes(value)) {
        issues.push(issue(field, `Must be one of: ${enumValues.join(', ')}`))
      } else {
        normalized[field] = value
      }
      continue
    }
    if (field === 'ended') {
      if (value !== 'true' && value !== 'false') {
        issues.push(issue(field, 'Must be true or false'))
      } else {
        normalized[field] = value === 'true'
      }
      continue
    }
    if (field === 'siteType') {
      normalized[field] = value
      continue
    }
    if (field === 'sortBy') {
      if (!SORT_FIELDS[type]?.includes(value)) {
        issues.push(issue(field, 'Is not an allowed sort field'))
      } else {
        normalized[field] = value
      }
    }
  }

  if (type !== 'dashboard') {
    normalized.limit ??= 50
    normalized.offset ??= 0
  }
  return { value: issues.length ? undefined : normalized, issues }
}
