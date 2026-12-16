const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const MAC_ADDRESS_PATTERNS = [
  /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i,
  /^(?:[0-9a-f]{2}-){5}[0-9a-f]{2}$/i,
  /^[0-9a-f]{6}[:-][0-9a-f]{6}$/i,
  /^(?:[0-9a-f]{4}\.){2}[0-9a-f]{4}$/i,
  /^(?:[0-9a-f]{4}-){2}[0-9a-f]{4}$/i,
  /^[0-9a-f]{12}$/i,
]

const API_ERROR_MESSAGE_KEYS = Object.freeze({
  DEVICE_NAME_CONFLICT: 'management.deviceNameConflict',
  INTERFACE_NAME_CONFLICT: 'management.interfaceNameConflict',
  INTERFACE_ALREADY_CONNECTED: 'management.interfaceAlreadyConnected',
  SITE_INACTIVE: 'management.connectionSiteInactive',
  DEVICE_INACTIVE: 'management.connectionDeviceInactive',
  DEVICE_MAINTENANCE: 'management.connectionDeviceMaintenance',
  RACK_CAPACITY_CONFLICT: 'management.rackCapacityConflict',
  RACK_PLACEMENT_OVERLAP: 'management.rackPlacementOverlap',
  DEVICE_PLACEMENT_OVERLAP: 'management.devicePlacementOverlap',
  RACK_CAPACITY_EXCEEDED: 'management.rackCapacityExceeded',
  RACK_DEVICE_SITE_MISMATCH: 'management.rackDeviceSiteMismatch',
  RACK_PLACEMENT_ALREADY_ENDED: 'management.rackPlacementAlreadyEnded',
  INVALID_PLACEMENT_END_TIME: 'management.invalidPlacementEndTime',
  RACK_NOT_FOUND: 'management.rackOrPlacementRackNotFound',
  RACK_PLACEMENT_NOT_FOUND: 'management.rackPlacementNotFound',
  DEVICE_NOT_FOUND: 'management.placementDeviceNotFound',
  SITE_NOT_FOUND: 'management.placementSiteNotFound',
  INVALID_SITE_ID: 'management.rackInvalidInput',
  INVALID_RACK_CODE: 'management.rackInvalidInput',
  INVALID_RACK_NAME: 'management.rackInvalidInput',
  INVALID_RACK_CAPACITY: 'management.rackInvalidInput',
  INVALID_RACK_LOCATION: 'management.rackInvalidInput',
  INVALID_RACK_ID: 'management.rackInvalidInput',
  INVALID_DEVICE_ID: 'management.rackPlacementInvalidInput',
  INVALID_RACK_PLACEMENT_ID: 'management.rackPlacementInvalidInput',
  INVALID_PLACEMENT_START_UNIT: 'management.rackPlacementInvalidInput',
  INVALID_PLACEMENT_END_UNIT: 'management.rackPlacementInvalidInput',
  INVALID_RACK_INPUT: 'management.rackInvalidInput',
  INVALID_RACK_PLACEMENT_INPUT: 'management.rackPlacementInvalidInput',
  PREFIX_OVERLAP: 'management.prefixOverlap',
  PREFIX_HAS_DEPENDENCIES: 'management.prefixHasDependencies',
  PREFIX_REPLACEMENT_REQUIRED: 'management.prefixReplacementRequired',
  PREFIX_PARENT_INVALID: 'management.prefixParentInvalid',
  PREFIX_ALREADY_RETIRED: 'management.prefixAlreadyRetired',
  VLAN_NUMBER_ALREADY_EXISTS: 'management.vlanNumberAlreadyExists',
  INTERFACE_VLAN_MEMBERSHIP_ALREADY_EXISTS: 'management.interfaceVlanMembershipAlreadyExists',
  INTERFACE_VLAN_ACCESS_MEMBERSHIP_CONFLICT: 'management.interfaceVlanAccessConflict',
  INTERFACE_VLAN_NATIVE_MEMBERSHIP_CONFLICT: 'management.interfaceVlanNativeConflict',
  INTERFACE_VLAN_MEMBERSHIP_CONFLICT: 'management.interfaceVlanMembershipConflict',
  INTERFACE_VLAN_MEMBERSHIP_REFERENCE_CONFLICT: 'management.interfaceVlanMembershipReferenceConflict',
  INTERFACE_VLAN_MEMBERSHIP_DEVICE_INACTIVE: 'management.interfaceVlanMembershipDeviceInactive',
  VALIDATION_ERROR: 'management.validationSummary',
})

function isValidEmail(value) {
  const email = value.trim().toLowerCase()
  const separator = email.indexOf('@')
  return Boolean(email)
    && !/\s/u.test(email)
    && separator > 0
    && separator === email.lastIndexOf('@')
    && separator !== email.length - 1
}

export function getManagementErrorMessage(cause, translate) {
  if (cause?.status === 403) return translate('management.forbidden')
  if (cause?.status === 401) return translate('management.sessionExpired')

  const messageKey = API_ERROR_MESSAGE_KEYS[cause?.code]
  if (messageKey) return translate(messageKey)
  if (cause?.message === 'no-changes') return translate('management.noChanges')

  const validation = /^(required|invalid-number|invalid-uuid|invalid-choice|invalid-format):(.+)$/
    .exec(cause?.message ?? '')
  if (validation) {
    const label = translate(`management.fields.${validation[2]}`)
    if (validation[1] === 'required') return `${label}: ${translate('management.requiredField')}`
    return translate('management.invalidValue')
  }

  return translate('management.requestFailed')
}

export function getManagementValidationPresentation(cause, fields, translate) {
  if (cause?.status !== 422 || cause?.code !== 'VALIDATION_ERROR') return null

  const fieldErrors = {}
  const issues = cause.details?.issues
  if (!Array.isArray(issues) || issues.length === 0) {
    return { summary: translate('management.validationSummary'), fieldErrors }
  }

  let hasUnmappedIssue = false
  for (const issue of issues) {
    const field = typeof issue?.field === 'string'
      ? fields.find((candidate) => candidate.key === issue.field)
      : null
    if (issue?.source !== 'body' || !field) {
      hasUnmappedIssue = true
      continue
    }

    const label = translate(`management.fields.${field.key}`)
    fieldErrors[field.key] = issue.message === 'Required'
      ? `${label}: ${translate('management.requiredField')}`
      : `${label}: ${translate('management.invalidValue')}`
  }

  return {
    summary: hasUnmappedIssue ? translate('management.validationSummary') : '',
    fieldErrors,
  }
}

const TECHNICAL_VALUE_FIELDS = new Set([
  'code',
  'fqdn',
  'hostname',
  'interface',
  'interfaceName',
  'ipAddress',
  'macAddress',
  'networkAddress',
  'parentPrefix',
  'prefix',
  'rackCode',
  'serialNumber',
  'url',
  'vlanNumber',
])

export function isTechnicalValueField(fieldKey, resourceKey = '', reportKey = '') {
  if (typeof fieldKey !== 'string') return false
  return TECHNICAL_VALUE_FIELDS.has(fieldKey)
    || (fieldKey === 'address'
      && (resourceKey === 'addresses' || resourceKey === 'assignments' || reportKey === 'addresses'))
    || fieldKey.endsWith('Id')
    || (fieldKey === 'name' && resourceKey === 'interfaces')
}

function isValidIsoTimestamp(value, { audit = false } = {}) {
  const pattern = audit
    ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|([+-])(\d{2}):(\d{2}))$/
    : /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(Z|([+-])(\d{2}):(\d{2}))$/i
  const match = pattern.exec(value)
  if (!match || !Number.isFinite(Date.parse(value))) return false

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  const offsetHour = Number((audit ? match[8] : match[9]) ?? 0)
  const offsetMinute = Number((audit ? match[9] : match[10]) ?? 0)
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = audit
    ? month >= 1 && month <= 12
      ? new Date(Date.UTC(year, month, 0)).getUTCDate()
      : 0
    : [
      31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
    ][month - 1]
  return Boolean(daysInMonth)
    && (audit || year >= 1)
    && day >= 1
    && day <= daysInMonth
    && hour <= 23
    && minute <= 59
    && second <= 59
    && offsetHour <= (audit ? 23 : 15)
    && offsetMinute <= 59
}

export function getWorkspaceViewState({ loading = false, error = null, items = [] } = {}) {
  if (loading) return 'loading'
  if (error) return error.status === 403 ? 'forbidden' : 'error'
  return items.length ? 'ready' : 'empty'
}

export function getAuditDetailFields(record) {
  return [
    'occurredAt',
    'actorUserId',
    'actorLabel',
    'action',
    'resourceType',
    'resourceId',
    'requestId',
    'summary',
  ].filter((field) => record?.[field] !== undefined
    && record[field] !== null
    && record[field] !== '')
}

export function filterRelationRows(relation, rows) {
  if (relation !== 'deviceTypes') return rows
  return rows.filter((row) => row.isActive === true)
}

export function isCreateParentRelation(resourceKey, relation) {
  return (resourceKey === 'devices' && relation === 'sites')
    || (resourceKey === 'interfaces' && relation === 'devices')
}

export function filterCreateRelationRows(resourceKey, relation, rows) {
  if (resourceKey === 'devices' && relation === 'sites') {
    return rows.filter((row) => row.isActive === true)
  }
  if (['prefixes', 'vlans'].includes(resourceKey) && relation === 'sites') {
    return rows.filter((row) => row.isActive === true)
  }
  if (resourceKey === 'interfaces' && relation === 'devices') {
    return rows.filter((row) => row.status === 'active')
  }
  return rows
}

export function filterCreatePrefixParentRows(rows, siteId) {
  if (!siteId) return []
  return rows.filter((row) => row.site?.id === siteId && row.retiredAt === null)
}

export function filterCreateVlanRowsForInterface(rows, interfaceRow) {
  const siteId = interfaceRow?.site?.id
  if (typeof siteId !== 'string') return []
  return rows.filter((row) => row.site?.id === siteId)
}

export function filterCreateRackRows(rows, deviceRow = null) {
  const deviceSiteId = deviceRow?.site?.id
  if (deviceRow && typeof deviceSiteId !== 'string') return []
  return rows.filter((row) => row.site?.isActive === true
    && (!deviceRow || row.site?.id === deviceSiteId))
}

export function filterCreatePlacementDeviceRows(rows, rackRow = null) {
  const rackSiteId = rackRow?.site?.id
  if (rackRow && typeof rackSiteId !== 'string') return []
  return rows.filter((row) => typeof row.status === 'string'
    && row.site?.isActive === true
    && row.status !== 'inactive'
    && (!rackRow || row.site?.id === rackSiteId))
}

export function canCreateRackPlacementWithOptions({
  rackId,
  deviceId,
  racks,
  devices,
  lookupsReady,
}) {
  if (!lookupsReady || !rackId || !deviceId) return false
  const rack = racks.find((item) => item.id === rackId)
  const device = devices.find((item) => item.id === deviceId)
  return Boolean(rack?.site?.isActive === true
    && device
    && device.site?.isActive === true
    && typeof device.status === 'string'
    && device.status !== 'inactive'
    && device.site?.id === rack.site.id)
}

export function canShowRackPlacementEndAction(placement) {
  return placement?.occupiedTo === null
}

export function canCreateNetworkPrefixWithOptions({
  siteId,
  parentPrefixId,
  activeSiteIds,
  eligibleParentPrefixIds,
  lookupsReady,
}) {
  return Boolean(lookupsReady && activeSiteIds.includes(siteId)
    && (!parentPrefixId || eligibleParentPrefixIds.includes(parentPrefixId)))
}

export function canCreateVlanWithOptions({ siteId, activeSiteIds, lookupsReady }) {
  return Boolean(lookupsReady && activeSiteIds.includes(siteId))
}

export function canCreateVlanMembershipWithOptions({
  interfaceId,
  vlanId,
  interfaces,
  eligibleVlanIds,
  lookupsReady,
}) {
  const selectedInterface = interfaces.find((item) => item.id === interfaceId)
  return Boolean(lookupsReady && selectedInterface
    && ['active', 'maintenance'].includes(selectedInterface.device?.status)
    && vlanId && eligibleVlanIds.includes(vlanId))
}

export function canShowNetworkPrefixActions(prefix) {
  return prefix?.retiredAt === null
}

export function getPrefixDisplayValue(value) {
  if (typeof value === 'string') return value || undefined
  if (!value || typeof value !== 'object') return undefined
  return value.cidr ?? value.prefix
}

export function getActivePhysicalConnectionInterfaceIds(connections) {
  const interfaceIds = new Set()
  for (const connection of Array.isArray(connections) ? connections : []) {
    if (connection?.connectionType !== 'physical' || connection.endedAt !== null) continue
    for (const endpoint of Array.isArray(connection.endpoints) ? connection.endpoints : []) {
      const interfaceId = endpoint?.interface?.id
      if (typeof interfaceId === 'string') interfaceIds.add(interfaceId)
    }
  }
  return interfaceIds
}

export function filterConnectionInterfaceOptions(options, {
  claimedInterfaceIds = new Set(),
  otherInterfaceId = '',
} = {}) {
  return options.filter(({ value }) =>
    value !== otherInterfaceId && !claimedInterfaceIds.has(value))
}

export function canCreateConnectionWithOptions({
  interfaceAId,
  interfaceBId,
  availableInterfaceIds,
  lookupsReady,
}) {
  if (!lookupsReady || !interfaceAId || !interfaceBId || interfaceAId === interfaceBId) {
    return false
  }
  return availableInterfaceIds.includes(interfaceAId)
    && availableInterfaceIds.includes(interfaceBId)
}

export function canManageConnectionActions(connection) {
  return connection?.connectionType === 'physical' && connection.endedAt === null
}

export function getActiveAssignedIpAddressIds(ipAddresses) {
  if (!Array.isArray(ipAddresses)) return null
  const activeAddressIds = new Set()
  for (const ipAddress of ipAddresses) {
    if (typeof ipAddress?.id !== 'string' || !Array.isArray(ipAddress.assignments)) {
      return null
    }
    for (const assignment of ipAddress.assignments) {
      if (!assignment || !Object.hasOwn(assignment, 'releasedAt')) return null
      if (assignment.releasedAt === null) activeAddressIds.add(ipAddress.id)
    }
  }
  return activeAddressIds
}

export function filterUnassignedIpAddressOptions(options, activeAssignedIpAddressIds) {
  if (!(activeAssignedIpAddressIds instanceof Set)) return []
  return options.filter(({ value }) => !activeAssignedIpAddressIds.has(value))
}

export function canCreateIpAddressAssignment({
  interfaceId,
  ipAddressId,
  availableIpAddressIds,
  lookupReady,
}) {
  return Boolean(lookupReady && interfaceId && ipAddressId
    && availableIpAddressIds.includes(ipAddressId))
}

export function canReleaseIpAddressAssignment(assignment) {
  return assignment?.releasedAt === null
}

export function getDeviceTypeCreateState({
  pending = false,
  loaded = false,
  error = null,
  activeOptions = [],
  selectedId = null,
} = {}) {
  const state = getRelationLookupState({
    pending,
    loaded,
    error,
    itemCount: activeOptions.length,
  })
  return {
    state,
    canSubmit: state === 'ready' && activeOptions.some(({ value }) => value === selectedId),
  }
}

export function isResourceWritable(role, resourceConfig) {
  const allowedRoles = resourceConfig?.writeRoles ?? ['admin', 'network-engineer']
  return allowedRoles.includes(role)
}

export function getRoleScopedFields(fields, role) {
  return fields.map((field) => {
    if (!field.optionsByRole) return field
    return { ...field, options: field.optionsByRole[role] ?? [] }
  })
}

export function buildResourcePath(resourceConfig, row, suffix = '') {
  const id = row?.[resourceConfig.idKey]
  if (typeof id !== 'string' || !id) throw new Error('missing-resource-id')
  return `${resourceConfig.path}/${encodeURIComponent(id)}${suffix ? `/${suffix}` : ''}`
}

export function buildRecordPath(path, row, suffix = '') {
  return buildResourcePath({ path, idKey: 'id' }, row, suffix)
}

export function buildPageRange(offset, itemCount) {
  if (itemCount === 0) return { start: 0, end: 0 }
  return { start: offset + 1, end: offset + itemCount }
}

export function getPaginationState(pagination, offset) {
  const limit = pagination?.limit
  if (!Number.isSafeInteger(limit) || limit <= 0
    || !Number.isSafeInteger(offset) || offset < 0) {
    return { hasPrevious: false, hasNext: false }
  }

  const hasPrevious = offset > 0
  if (Object.hasOwn(pagination, 'total')) {
    const total = pagination.total
    const validTotal = (typeof total === 'number' && Number.isSafeInteger(total) && total >= 0)
      || (typeof total === 'string' && /^\d+$/.test(total))
    if (!validTotal) return { hasPrevious, hasNext: false }
    return {
      hasPrevious,
      hasNext: BigInt(offset) + BigInt(limit) < BigInt(total),
    }
  }

  return { hasPrevious, hasNext: pagination?.hasMore === true }
}

export function buildInventoryListParams(search, limit, offset, siteId = '') {
  const params = { limit, offset }
  const normalizedSearch = search.trim()
  if (normalizedSearch) params.search = normalizedSearch
  if (siteId) params.siteId = siteId
  return params
}

export function getValidPageOffset(total, limit, offset) {
  if (!Number.isSafeInteger(total) || total < 0
    || !Number.isSafeInteger(limit) || limit <= 0
    || !Number.isSafeInteger(offset) || offset < 0
    || offset < total) return null
  return Math.floor(Math.max(total - 1, 0) / limit) * limit
}

export function getPageFailureRollbackOffset({
  requestKey,
  currentKey,
  lastSuccessfulOffset,
}) {
  if (requestKey !== currentKey
    || !Number.isSafeInteger(lastSuccessfulOffset)
    || lastSuccessfulOffset < 0) return null
  return lastSuccessfulOffset
}

export function isCurrentRequest(requestId, latestRequestId, requestKey, currentKey) {
  return requestId === latestRequestId && requestKey === currentKey
}

const relationInvalidationsByMutation = Object.freeze({
  'connections:create': ['connections'],
  'connections:end': ['connections'],
  'deviceTypes:create': ['deviceTypes'],
  'deviceTypes:update': ['deviceTypes'],
  'deviceTypes:deactivate': ['deviceTypes'],
  'sites:create': ['sites'],
  'sites:update': [
    'sites', 'devices', 'interfaces', 'prefixes', 'addresses', 'vlans', 'racks',
  ],
  'sites:deactivate': [
    'sites', 'devices', 'interfaces', 'prefixes', 'addresses', 'vlans', 'racks',
  ],
  'devices:create': ['devices'],
  'devices:update': ['devices', 'interfaces', 'addresses', 'vlans'],
  'devices:status': ['devices', 'interfaces', 'addresses', 'vlans'],
  'interfaces:create': ['interfaces'],
  'interfaces:update': ['interfaces', 'addresses', 'vlans'],
  'prefixes:create': ['prefixes'],
  'prefixes:update': ['prefixes'],
  'prefixes:replace': ['prefixes', 'addresses'],
  'prefixes:retire': ['prefixes', 'addresses'],
  'addresses:create': ['addresses'],
  'addresses:update': ['addresses'],
  'assignments:create': ['addresses'],
  'assignments:release': ['addresses'],
  'vlans:create': ['vlans'],
  'vlans:update': ['vlans'],
  'memberships:create': ['vlans'],
  'memberships:update': ['vlans'],
  'memberships:remove': ['vlans'],
  'racks:create': ['racks'],
  'racks:update': ['racks'],
})

export function getRelationInvalidationKeys(mutationKey) {
  return Object.hasOwn(relationInvalidationsByMutation, mutationKey)
    ? relationInvalidationsByMutation[mutationKey]
    : []
}

export function nextRequestGeneration(requestGenerations, key) {
  const generation = (requestGenerations.get(key) ?? 0) + 1
  requestGenerations.set(key, generation)
  return generation
}

export function isLatestRelationRequest(requestId, latestRequestId) {
  return requestId === latestRequestId
}

export function getRelationLookupState({
  pending = false,
  loaded = false,
  error = null,
  itemCount = 0,
} = {}) {
  if (pending) return 'loading'
  if (error) return 'error'
  if (!loaded) return 'unavailable'
  return itemCount > 0 ? 'ready' : 'empty'
}

export function getMembershipOperationOutcome(selectionCurrent, succeeded) {
  return {
    noticeType: succeeded ? 'success' : 'error',
    refreshOriginal: selectionCurrent && succeeded,
  }
}

export function validateFieldValue(field, value) {
  if (typeof value !== 'string') throw new Error(`invalid-value:${field.key}`)
  if (field.type === 'uuid' && !UUID_PATTERN.test(value)) {
    throw new Error(`invalid-uuid:${field.key}`)
  }
  if (field.type === 'choice' && !field.options.includes(value)) {
    throw new Error(`invalid-choice:${field.key}`)
  }
  if (field.validation === 'email' && !isValidEmail(value)) {
    throw new Error(`invalid-format:${field.key}`)
  }
  if (field.validation === 'macAddress'
    && !MAC_ADDRESS_PATTERNS.some((pattern) => pattern.test(value))) {
    throw new Error(`invalid-format:${field.key}`)
  }
  if (field.type === 'timestamp'
    && !isValidIsoTimestamp(value, { audit: field.validation === 'auditTimestamp' })) {
    throw new Error(`invalid-format:${field.key}`)
  }
}

export function buildFormPayload(fields, values, dirtyFields = new Set(), {
  patch = false,
  includeFixed = {},
} = {}) {
  const payload = { ...includeFixed }
  for (const field of fields) {
    if (patch && !dirtyFields.has(field.key)) continue
    const raw = values[field.key]
    if (raw === '' || raw === undefined) {
      if (field.required && !field.nullable) {
        throw new Error(`required:${field.key}`)
      }
      if (field.required && field.nullable) {
        payload[field.key] = null
        continue
      }
      if (patch && field.nullable !== false) payload[field.key] = null
      continue
    }

    let value = raw
    if (field.type === 'number') {
      value = Number(raw)
      if (!Number.isSafeInteger(value) || value < field.min || value > field.max) {
        throw new Error(`invalid-number:${field.key}`)
      }
    } else if (typeof value !== 'string') {
      throw new Error(`invalid-value:${field.key}`)
    }

    if (typeof value === 'string' && field.required && !value.trim()) {
      throw new Error(`required:${field.key}`)
    }
    if (field.type !== 'number') validateFieldValue(field, value)
    payload[field.key] = value
  }
  if (patch && !Object.keys(payload).length) throw new Error('no-changes')
  return payload
}
