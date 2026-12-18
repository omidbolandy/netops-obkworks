import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import {
  createSiteLookup,
  getSharedSiteOptions,
  runSiteMutationWithRefresh,
} from './siteLookup.js'
import {
  buildFormPayload,
  buildPageRange,
  getAuditDetailFields,
  getPageFailureRollbackOffset,
  getPaginationState,
  buildInventoryListParams,
  getValidPageOffset,
  buildRecordPath,
  buildResourcePath,
  getMembershipOperationOutcome,
  getManagementErrorMessage,
  getManagementValidationPresentation,
  isTechnicalValueField,
  getActivePhysicalConnectionInterfaceIds,
  filterConnectionInterfaceOptions,
  canCreateConnectionWithOptions,
  canManageConnectionActions,
  getActiveAssignedIpAddressIds,
  filterUnassignedIpAddressOptions,
  canCreateIpAddressAssignment,
  canReleaseIpAddressAssignment,
  filterCreatePrefixParentRows,
  filterCreateRackRows,
  filterCreatePlacementDeviceRows,
  filterCreateVlanRowsForInterface,
  canCreateNetworkPrefixWithOptions,
  canCreateRackPlacementWithOptions,
  canCreateVlanWithOptions,
  canCreateVlanMembershipWithOptions,
  canShowNetworkPrefixActions,
  getPrefixDisplayValue,
  canShowRackPlacementEndAction,
  getRelationInvalidationKeys,
  getRelationLookupState,
  getWorkspaceViewState,
  filterRelationRows,
  filterCreateRelationRows,
  isCreateParentRelation,
  getDeviceTypeCreateState,
  getRoleScopedFields,
  isResourceWritable,
  isLatestRelationRequest,
  isCurrentRequest,
  nextRequestGeneration,
  validateFieldValue,
} from './viewLogic.js'
import { auditActions, inventoryResources, relations, reports } from './featureConfig.js'
import { managementPageKeys, managementPages } from '../router/managementPages.js'
import { translate, translations } from '../i18n/translations.js'
import {
  formatDashboardMetric,
  formatDashboardTimestamp,
  formatIsoTimestamp,
  getDashboardMetricGroups,
} from './dashboardMetrics.js'
import { AUDIT_ACTIONS } from '../../server/src/repositories/auditRepository.js'

test('Audit filters include every repository action and event details expose only available IDs', () => {
  assert.deepEqual([...auditActions].sort(), [...AUDIT_ACTIONS].sort())
  assert.deepEqual(getAuditDetailFields({
    occurredAt: '2026-01-01T00:00:00.000Z',
    actorUserId: '00000000-0000-4000-8000-000000000001',
    actorLabel: null,
    action: 'auth.login.failed',
    resourceType: 'authentication',
    resourceId: null,
    requestId: '00000000-0000-4000-8000-000000000002',
    summary: 'Authentication failed.',
  }), [
    'occurredAt',
    'actorUserId',
    'action',
    'resourceType',
    'requestId',
    'summary',
  ])
})

test('workspace view-state logic distinguishes loading, empty, ready, errors, and forbidden', () => {
  assert.equal(getWorkspaceViewState({ loading: true, items: [] }), 'loading')
  assert.equal(getWorkspaceViewState({ items: [] }), 'empty')
  assert.equal(getWorkspaceViewState({ items: [{ id: 'one' }] }), 'ready')
  assert.equal(getWorkspaceViewState({ error: new Error('offline') }), 'error')
  assert.equal(getWorkspaceViewState({ error: { status: 403 } }), 'forbidden')
  assert.equal(
    getWorkspaceViewState({ loading: true, error: { status: 403 }, items: [] }),
    'loading',
  )
})

test('Dashboard metrics are grouped by domain and include every API summary value', () => {
  const dashboard = {
    generatedAt: '2026-12-08T06:00:00.000Z',
    filters: { siteId: null },
    sites: { total: '3', active: '2', inactive: '1' },
    devices: { total: '5', active: '3', inactive: '1', maintenance: '1' },
    interfaces: { total: '8', administrativeEnabled: '6', administrativeDisabled: '2' },
    ipam: {
      prefixes: { total: '4', active: '3', retired: '1' },
      ipAddresses: { total: '12', assigned: '5', unassigned: '7' },
    },
    vlans: {
      total: '2',
      memberships: {
        total: '6',
        byMembershipMode: { access: '3', tagged: '2', native: '1' },
      },
    },
    racks: { total: '2', totalCapacityUnits: '84', occupiedUnits: '12', availableUnits: '72' },
    connections: {
      physical: { total: '4', notEnded: '3', ended: '1' },
      logical: { total: '2', notEnded: '1', ended: '1' },
    },
  }
  const groups = getDashboardMetricGroups(dashboard)

  assert.deepEqual(groups.map(({ key }) => key), [
    'inventory', 'ipam', 'vlan', 'rackCapacity', 'connections',
  ])
  assert.equal(groups.reduce((count, group) => count + group.metrics.length, 0), 31)
  assert.equal(groups[0].metrics[0].key, 'sitesTotal')
  assert.equal(groups[2].metrics.find(({ key }) => key === 'membershipsNative').value, '1')
  assert.equal(groups[3].metrics.find(({ key }) => key === 'rackAvailableUnits').value, '72')
  assert.equal(groups[4].metrics.find(({ key }) => key === 'logicalConnectionsActive').value, '1')
  assert.equal(getDashboardMetricGroups({
    sites: { total: '0' },
    devices: { total: '0' },
  })[0].metrics.every(({ value }) => value === '0'), true)
  assert.deepEqual(getDashboardMetricGroups(null), [])
})

test('Dashboard headings and every metric label are translated in English and Persian', () => {
  const groups = getDashboardMetricGroups({
    sites: { total: '0', active: '0', inactive: '0' },
    devices: { total: '0', active: '0', inactive: '0', maintenance: '0' },
    interfaces: { total: '0', administrativeEnabled: '0', administrativeDisabled: '0' },
    ipam: {
      prefixes: { total: '0', active: '0', retired: '0' },
      ipAddresses: { total: '0', assigned: '0', unassigned: '0' },
    },
    vlans: {
      total: '0',
      memberships: { total: '0', byMembershipMode: { access: '0', tagged: '0', native: '0' } },
    },
    racks: { total: '0', totalCapacityUnits: '0', occupiedUnits: '0', availableUnits: '0' },
    connections: {
      physical: { total: '0', notEnded: '0', ended: '0' },
      logical: { total: '0', notEnded: '0', ended: '0' },
    },
  })

  for (const locale of ['en', 'fa']) {
    for (const { key, metrics } of groups) {
      assert.notEqual(translate(locale, `management.dashboardGroups.${key}`),
        `management.dashboardGroups.${key}`)
      for (const metric of metrics) {
        const translationKey = `management.dashboardMetrics.${metric.key}`
        assert.notEqual(translate(locale, translationKey), translationKey)
      }
    }
    for (const report of reports) {
      for (const column of report.columns) {
        const translationKey = `management.fields.${column}`
        assert.notEqual(translate(locale, translationKey), translationKey)
      }
    }
    for (const countKey of ['total', 'access', 'tagged', 'native']) {
      const translationKey = `management.reportCounts.${countKey}`
      assert.notEqual(translate(locale, translationKey), translationKey)
    }
    for (const endpointKey of ['endpointA', 'endpointB']) {
      const translationKey = `management.${endpointKey}`
      assert.notEqual(translate(locale, translationKey), translationKey)
    }
  }
  assert.notEqual(
    translations.en.management.dashboardMetrics.sitesTotal,
    translations.en.management.dashboardMetrics.devicesTotal,
  )
  assert.notEqual(
    translations.fa.management.dashboardMetrics.sitesTotal,
    translations.fa.management.dashboardMetrics.devicesTotal,
  )
})

test('Dashboard numbers and generated timestamp use the selected locale', () => {
  assert.equal(formatDashboardMetric('12345678901234567890', 'en'), '12,345,678,901,234,567,890')
  assert.equal(formatDashboardMetric('12345678901234567890', 'fa'), '۱۲٬۳۴۵٬۶۷۸٬۹۰۱٬۲۳۴٬۵۶۷٬۸۹۰')

  const timestamp = '2026-12-08T06:00:00.000Z'
  assert.equal(
    formatDashboardTimestamp(timestamp, 'en'),
    new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp)),
  )
  assert.equal(
    formatDashboardTimestamp(timestamp, 'fa'),
    new Intl.DateTimeFormat('fa', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp)),
  )
  assert.equal(formatDashboardTimestamp('not-a-timestamp', 'en'), null)

  for (const value of [
    '2026-12-18T15:12:24.274Z',
    '2026-12-08T15:12:09.046403+00:00',
  ]) {
    const formatted = formatIsoTimestamp(value, 'en')
    assert.equal(formatted, formatDashboardTimestamp(value, 'en'))
    assert.ok(formatted)
    assert.ok(!formatted.includes('T'))
  }
  assert.equal(formatIsoTimestamp('2026-12-18', 'en'), null)
  assert.equal(formatIsoTimestamp('not-a-timestamp', 'en'), null)
})

test('all supported reports retain their APIs and include useful response fields', () => {
  assert.deepEqual(reports.map(({ key }) => key), [
    'sites', 'devices', 'interfaces', 'vlans', 'prefixes', 'addresses',
    'racks', 'placements', 'connections',
  ])
  const columns = Object.fromEntries(reports.map(({ key, columns: reportColumns }) => [
    key,
    reportColumns,
  ]))
  assert.deepEqual(columns.racks.slice(-3), ['occupiedUnits', 'availableUnits', 'location'])
  assert.ok(columns.vlans.includes('membershipCounts'))
  assert.deepEqual(
    columns.addresses.filter((key) => ['assignmentStatus', 'assignedAt'].includes(key)),
    ['assignmentStatus', 'assignedAt'],
  )
  assert.ok(columns.sites.includes('address'))
  assert.ok(columns.devices.includes('deviceType'))
  assert.ok(columns.interfaces.includes('device'))
  assert.ok(columns.prefixes.includes('parentPrefix'))
  assert.ok(columns.placements.includes('statusAtAsOf'))
  assert.ok(columns.connections.includes('endpoints'))
  assert.ok(reports.every(({ path, collection, sort }) =>
    path.startsWith('/reports/') && Boolean(collection) && sort.includes('id')))
})

test('management API errors use localized conflict messages and never expose raw details', () => {
  for (const [locale, code, key] of [
    ['en', 'DEVICE_NAME_CONFLICT', 'deviceNameConflict'],
    ['fa', 'DEVICE_NAME_CONFLICT', 'deviceNameConflict'],
    ['en', 'INTERFACE_NAME_CONFLICT', 'interfaceNameConflict'],
    ['fa', 'INTERFACE_NAME_CONFLICT', 'interfaceNameConflict'],
  ]) {
    const rawMessage = 'duplicate key violates uq_private_index'
    assert.equal(
      getManagementErrorMessage({
        status: 409,
        code,
        message: rawMessage,
      }, (translationKey) => translate(locale, translationKey)),
      translations[locale].management[key],
    )
  }

  const translateManagement = (key) => translate('en', key)
  assert.equal(getManagementErrorMessage({
    status: 409,
    code: 'API_ERROR',
    message: 'duplicate key violates uq_private_index',
  }, translateManagement), translations.en.management.requestFailed)
  assert.equal(getManagementErrorMessage({
    status: 503,
    code: 'DATABASE_OPERATION_FAILED',
    message: 'private PostgreSQL diagnostic',
  }, translateManagement), translations.en.management.requestFailed)
  for (const [locale, code, key] of [
    ['en', 'INTERFACE_ALREADY_CONNECTED', 'interfaceAlreadyConnected'],
    ['fa', 'INTERFACE_ALREADY_CONNECTED', 'interfaceAlreadyConnected'],
    ['en', 'SITE_INACTIVE', 'connectionSiteInactive'],
    ['fa', 'SITE_INACTIVE', 'connectionSiteInactive'],
    ['en', 'DEVICE_INACTIVE', 'connectionDeviceInactive'],
    ['fa', 'DEVICE_INACTIVE', 'connectionDeviceInactive'],
    ['en', 'DEVICE_MAINTENANCE', 'connectionDeviceMaintenance'],
    ['fa', 'DEVICE_MAINTENANCE', 'connectionDeviceMaintenance'],
  ]) {
    assert.equal(getManagementErrorMessage({
      status: 422,
      code,
      message: 'private database diagnostic',
    }, (translationKey) => translate(locale, translationKey)), translations[locale].management[key])
  }
  for (const locale of ['en', 'fa']) {
    for (const key of [
      'connectionLookupFailed',
      'connectionSelectionInvalid',
      'noConnectionInterfaces',
      'ipAssignmentLookupFailed',
      'ipAssignmentSelectionInvalid',
      'noUnassignedIpAddresses',
    ]) {
      assert.ok(translations[locale].management[key])
    }
  }
  assert.equal(getManagementErrorMessage({
    status: 403,
    code: 'FORBIDDEN',
    message: 'private details',
  }, translateManagement), translations.en.management.forbidden)
  assert.equal(getManagementErrorMessage({
    message: 'required:name',
  }, translateManagement), `${translations.en.management.fields.name}: ${translations.en.management.requiredField}`)
})

test('validation issues map only reliable form fields to localized safe messages', () => {
  const fields = [{ key: 'hostname' }, { key: 'macAddress' }]
  const cause = {
    status: 422,
    code: 'VALIDATION_ERROR',
    message: 'private validation diagnostic',
    details: {
      issues: [
        { source: 'body', field: 'hostname', message: 'Required' },
        { source: 'body', field: 'macAddress', message: 'private SQL diagnostic' },
      ],
    },
  }

  for (const locale of ['en', 'fa']) {
    const translateManagement = (key) => translate(locale, key)
    const presentation = getManagementValidationPresentation(cause, fields, translateManagement)
    assert.equal(presentation.summary, '')
    assert.equal(presentation.fieldErrors.hostname,
      `${translate(locale, 'management.fields.hostname')}: ${translate(locale, 'management.requiredField')}`)
    assert.equal(presentation.fieldErrors.macAddress,
      `${translate(locale, 'management.fields.macAddress')}: ${translate(locale, 'management.invalidValue')}`)
    assert.doesNotMatch(JSON.stringify(presentation), /private|SQL|diagnostic/i)
  }
})

test('unknown validation structures receive a safe summary without raw backend details', () => {
  const translateManagement = (key) => translate('en', key)
  for (const details of [
    undefined,
    { issues: 'malformed' },
    { issues: [{ source: 'query', field: 'hostname', message: 'private exception' }] },
    { issues: [{ source: 'body', field: 'unknownField', message: 'private exception' }] },
  ]) {
    const presentation = getManagementValidationPresentation({
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'database stack trace',
      details,
    }, [{ key: 'hostname' }], translateManagement)
    assert.equal(presentation.summary, translate('en', 'management.validationSummary'))
    assert.deepEqual(presentation.fieldErrors, {})
    assert.doesNotMatch(JSON.stringify(presentation), /database|stack|private|exception/i)
  }
  assert.equal(getManagementErrorMessage({
    status: 422,
    code: 'VALIDATION_ERROR',
    message: 'raw database details',
  }, translateManagement), translate('en', 'management.validationSummary'))
})

test('identifies only explicit network technical values for bidi isolation', () => {
  assert.equal(isTechnicalValueField('hostname'), true)
  assert.equal(isTechnicalValueField('macAddress'), true)
  assert.equal(isTechnicalValueField('vlanNumber'), true)
  assert.equal(isTechnicalValueField('address', 'addresses'), true)
  assert.equal(isTechnicalValueField('address', 'sites'), false)
  assert.equal(isTechnicalValueField('address', '', 'addresses'), true)
  assert.equal(isTechnicalValueField('name', 'interfaces'), true)
  assert.equal(isTechnicalValueField('name', 'devices'), false)
  assert.equal(isTechnicalValueField('description', 'interfaces'), false)
  assert.equal(isTechnicalValueField(null), false)
})

test('Rack Placement Create filters eligible selectors and validates same-Site pairs', () => {
  const racks = [
    { id: 'rack-a', site: { id: 'site-a', isActive: true } },
    { id: 'rack-b', site: { id: 'site-b', isActive: true } },
    { id: 'rack-inactive-site', site: { id: 'site-a', isActive: false } },
  ]
  const devices = [
    { id: 'device-a', site: { id: 'site-a', isActive: true }, status: 'active' },
    { id: 'device-maintenance', site: { id: 'site-a', isActive: true }, status: 'maintenance' },
    { id: 'device-b', site: { id: 'site-b', isActive: true }, status: 'active' },
    { id: 'device-inactive', site: { id: 'site-a', isActive: true }, status: 'inactive' },
    { id: 'device-inactive-site', site: { id: 'site-a', isActive: false }, status: 'active' },
  ]

  assert.deepEqual(filterCreateRackRows(racks), racks.slice(0, 2))
  assert.deepEqual(filterCreateRackRows(racks, devices[0]), [racks[0]])
  assert.deepEqual(filterCreatePlacementDeviceRows(devices), devices.slice(0, 3))
  assert.deepEqual(filterCreatePlacementDeviceRows(devices, racks[0]), devices.slice(0, 2))
  assert.equal(canCreateRackPlacementWithOptions({
    rackId: 'rack-a',
    deviceId: 'device-maintenance',
    racks,
    devices,
    lookupsReady: true,
  }), true)
  assert.equal(canCreateRackPlacementWithOptions({
    rackId: 'rack-a',
    deviceId: 'device-inactive',
    racks,
    devices,
    lookupsReady: true,
  }), false)
  assert.equal(canCreateRackPlacementWithOptions({
    rackId: 'rack-a',
    deviceId: 'device-inactive-site',
    racks,
    devices,
    lookupsReady: true,
  }), false)
  assert.equal(canCreateRackPlacementWithOptions({
    rackId: 'rack-a',
    deviceId: 'device-b',
    racks,
    devices,
    lookupsReady: true,
  }), false)
  assert.equal(canCreateRackPlacementWithOptions({
    rackId: 'rack-a',
    deviceId: 'device-a',
    racks,
    devices,
    lookupsReady: false,
  }), false)
})

test('Rack Placement End action is visible only while the Placement is active', () => {
  assert.equal(canShowRackPlacementEndAction({ occupiedTo: null }), true)
  assert.equal(canShowRackPlacementEndAction({ occupiedTo: '2026-01-02T00:00:00Z' }), false)
  assert.equal(canShowRackPlacementEndAction({}), false)
})

test('verified Rack and Rack Placement errors use safe translated messages', () => {
  const errors = [
    ['SITE_NOT_FOUND', 'placementSiteNotFound'],
    ['SITE_INACTIVE', 'connectionSiteInactive'],
    ['RACK_NOT_FOUND', 'rackOrPlacementRackNotFound'],
    ['RACK_PLACEMENT_NOT_FOUND', 'rackPlacementNotFound'],
    ['DEVICE_NOT_FOUND', 'placementDeviceNotFound'],
    ['DEVICE_INACTIVE', 'connectionDeviceInactive'],
    ['RACK_PLACEMENT_OVERLAP', 'rackPlacementOverlap'],
    ['DEVICE_PLACEMENT_OVERLAP', 'devicePlacementOverlap'],
    ['RACK_CAPACITY_EXCEEDED', 'rackCapacityExceeded'],
    ['RACK_CAPACITY_CONFLICT', 'rackCapacityConflict'],
    ['RACK_DEVICE_SITE_MISMATCH', 'rackDeviceSiteMismatch'],
    ['RACK_PLACEMENT_ALREADY_ENDED', 'rackPlacementAlreadyEnded'],
    ['INVALID_PLACEMENT_END_TIME', 'invalidPlacementEndTime'],
    ['INVALID_SITE_ID', 'rackInvalidInput'],
    ['INVALID_RACK_CODE', 'rackInvalidInput'],
    ['INVALID_RACK_NAME', 'rackInvalidInput'],
    ['INVALID_RACK_CAPACITY', 'rackInvalidInput'],
    ['INVALID_RACK_LOCATION', 'rackInvalidInput'],
    ['INVALID_RACK_ID', 'rackInvalidInput'],
    ['INVALID_DEVICE_ID', 'rackPlacementInvalidInput'],
    ['INVALID_RACK_PLACEMENT_ID', 'rackPlacementInvalidInput'],
    ['INVALID_PLACEMENT_START_UNIT', 'rackPlacementInvalidInput'],
    ['INVALID_PLACEMENT_END_UNIT', 'rackPlacementInvalidInput'],
    ['INVALID_RACK_INPUT', 'rackInvalidInput'],
    ['INVALID_RACK_PLACEMENT_INPUT', 'rackPlacementInvalidInput'],
  ]
  for (const locale of ['en', 'fa']) {
    for (const [code, key] of errors) {
      assert.equal(getManagementErrorMessage({
        status: 409,
        code,
        message: 'private database diagnostic',
      }, (translationKey) => translate(locale, translationKey)), translations[locale].management[key])
    }
    assert.equal(getManagementErrorMessage({
      status: 409,
      code: 'UNRECOGNIZED_RACK_ERROR',
      message: 'private database diagnostic',
    }, (translationKey) => translate(locale, translationKey)), translations[locale].management.requestFailed)
  }
})

test('Network Prefix and VLAN Create options require active Sites without changing general lookups', () => {
  const sites = [
    { id: 'active-site', isActive: true },
    { id: 'inactive-site', isActive: false },
  ]
  const prefixSiteOptions = filterCreateRelationRows('prefixes', 'sites', sites)
  const vlanSiteOptions = filterCreateRelationRows('vlans', 'sites', sites)

  assert.deepEqual(prefixSiteOptions, [{ id: 'active-site', isActive: true }])
  assert.deepEqual(vlanSiteOptions, prefixSiteOptions)
  assert.equal(filterRelationRows('sites', sites), sites)

  const prefixes = [
    { id: 'same-site-current', site: { id: 'active-site' }, retiredAt: null },
    { id: 'same-site-retired', site: { id: 'active-site' }, retiredAt: '2026-01-01T00:00:00Z' },
    { id: 'other-site-current', site: { id: 'inactive-site' }, retiredAt: null },
  ]
  assert.deepEqual(filterCreatePrefixParentRows(prefixes, 'active-site'), [prefixes[0]])
  assert.deepEqual(filterCreatePrefixParentRows(prefixes, ''), [])

  assert.equal(canCreateNetworkPrefixWithOptions({
    siteId: 'active-site',
    parentPrefixId: 'same-site-current',
    activeSiteIds: ['active-site'],
    eligibleParentPrefixIds: ['same-site-current'],
    lookupsReady: true,
  }), true)
  assert.equal(canCreateNetworkPrefixWithOptions({
    siteId: 'active-site',
    parentPrefixId: 'same-site-retired',
    activeSiteIds: ['active-site'],
    eligibleParentPrefixIds: ['same-site-current'],
    lookupsReady: true,
  }), false)
  assert.equal(canCreateVlanWithOptions({
    siteId: 'inactive-site',
    activeSiteIds: ['active-site'],
    lookupsReady: true,
  }), false)
})

test('VLAN Membership Create options stay within the selected Interface Site and preserve status policy', () => {
  const interfaces = [
    { id: 'active-device-interface', site: { id: 'site-a' }, device: { status: 'active' } },
    { id: 'maintenance-device-interface', site: { id: 'site-a' }, device: { status: 'maintenance' } },
    { id: 'inactive-device-interface', site: { id: 'site-a' }, device: { status: 'inactive' } },
    { id: 'disabled-admin-interface', site: { id: 'site-a' }, device: { status: 'active' }, administrativeStatus: 'disabled' },
  ]
  const vlans = [
    { id: 'vlan-a', site: { id: 'site-a' } },
    { id: 'vlan-b', site: { id: 'site-b' } },
  ]

  assert.deepEqual(filterCreateVlanRowsForInterface(vlans, interfaces[0]), [vlans[0]])
  assert.deepEqual(filterCreateVlanRowsForInterface(vlans, null), [])
  assert.equal(filterRelationRows('vlans', vlans), vlans)
  for (const networkInterface of [interfaces[0], interfaces[1], interfaces[3]]) {
    assert.equal(canCreateVlanMembershipWithOptions({
      interfaceId: networkInterface.id,
      vlanId: 'vlan-a',
      interfaces,
      eligibleVlanIds: ['vlan-a'],
      lookupsReady: true,
    }), true)
  }
  assert.equal(canCreateVlanMembershipWithOptions({
    interfaceId: 'inactive-device-interface',
    vlanId: 'vlan-a',
    interfaces,
    eligibleVlanIds: ['vlan-a'],
    lookupsReady: true,
  }), false)
  assert.equal(canCreateVlanMembershipWithOptions({
    interfaceId: 'active-device-interface',
    vlanId: 'vlan-b',
    interfaces,
    eligibleVlanIds: ['vlan-a'],
    lookupsReady: true,
  }), false)
  assert.equal(canCreateVlanMembershipWithOptions({
    interfaceId: 'active-device-interface',
    vlanId: 'vlan-a',
    interfaces,
    eligibleVlanIds: ['vlan-a'],
    lookupsReady: false,
  }), false)
})

test('retired Prefixes have no Replace or Retire actions', () => {
  assert.equal(canShowNetworkPrefixActions({ retiredAt: null }), true)
  assert.equal(canShowNetworkPrefixActions({ retiredAt: '2026-01-01T00:00:00Z' }), false)
  assert.equal(canShowNetworkPrefixActions({}), false)
})

test('Prefix display preserves CIDR strings and object values while allowing empty fallbacks', () => {
  assert.equal(getPrefixDisplayValue('192.168.10.0/24'), '192.168.10.0/24')
  assert.equal(getPrefixDisplayValue({ cidr: '192.168.20.0/24' }), '192.168.20.0/24')
  assert.equal(getPrefixDisplayValue({ prefix: '192.168.30.0/24' }), '192.168.30.0/24')

  for (const emptyValue of [null, undefined, '']) {
    assert.equal(getPrefixDisplayValue(emptyValue), undefined)
  }
})

test('known Prefix, VLAN, and Membership conflicts use safe localized messages', () => {
  const errors = [
    ['PREFIX_OVERLAP', 'prefixOverlap'],
    ['PREFIX_HAS_DEPENDENCIES', 'prefixHasDependencies'],
    ['PREFIX_REPLACEMENT_REQUIRED', 'prefixReplacementRequired'],
    ['PREFIX_PARENT_INVALID', 'prefixParentInvalid'],
    ['PREFIX_ALREADY_RETIRED', 'prefixAlreadyRetired'],
    ['VLAN_NUMBER_ALREADY_EXISTS', 'vlanNumberAlreadyExists'],
    ['INTERFACE_VLAN_MEMBERSHIP_ALREADY_EXISTS', 'interfaceVlanMembershipAlreadyExists'],
    ['INTERFACE_VLAN_ACCESS_MEMBERSHIP_CONFLICT', 'interfaceVlanAccessConflict'],
    ['INTERFACE_VLAN_NATIVE_MEMBERSHIP_CONFLICT', 'interfaceVlanNativeConflict'],
    ['INTERFACE_VLAN_MEMBERSHIP_CONFLICT', 'interfaceVlanMembershipConflict'],
    ['INTERFACE_VLAN_MEMBERSHIP_REFERENCE_CONFLICT', 'interfaceVlanMembershipReferenceConflict'],
    ['INTERFACE_VLAN_MEMBERSHIP_DEVICE_INACTIVE', 'interfaceVlanMembershipDeviceInactive'],
  ]
  for (const locale of ['en', 'fa']) {
    for (const [code, key] of errors) {
      assert.equal(getManagementErrorMessage({
        status: 409,
        code,
        message: 'private database diagnostic',
      }, (translationKey) => translate(locale, translationKey)), translations[locale].management[key])
    }
    for (const key of [
      ...errors.map(([, translationKey]) => translationKey),
      'noActiveSitesForResource',
      'selectInterfaceFirst',
      'noVlansForInterfaceSite',
      'noEligibleRelation',
      'relationSelectionInvalid',
    ]) {
      assert.ok(translations[locale].management[key])
    }
  }
  assert.equal(getManagementErrorMessage({
    status: 409,
    code: 'UNRECOGNIZED_CONFLICT',
    message: 'private database diagnostic',
  }, (translationKey) => translate('en', translationKey)), translations.en.management.requestFailed)
})

test('IP Assignment Create options exclude only addresses with unreleased assignments', () => {
  const addresses = [
    { id: 'active-ip', assignments: [{ releasedAt: null }] },
    { id: 'released-ip', assignments: [{ releasedAt: '2026-01-01T00:00:00Z' }] },
    { id: 'never-assigned-ip', assignments: [] },
  ]
  const options = addresses.map(({ id }) => ({ value: id, label: id }))
  const genericLookupOptions = [...options]
  const activeIds = getActiveAssignedIpAddressIds(addresses)

  assert.deepEqual([...activeIds], ['active-ip'])
  assert.deepEqual(filterUnassignedIpAddressOptions(options, activeIds), [
    { value: 'released-ip', label: 'released-ip' },
    { value: 'never-assigned-ip', label: 'never-assigned-ip' },
  ])
  assert.equal(filterRelationRows('addresses', genericLookupOptions), genericLookupOptions)
  assert.deepEqual(options, genericLookupOptions)
  assert.equal(getActiveAssignedIpAddressIds([{ id: 'unknown', assignments: [{}] }]), null)
  assert.deepEqual(filterUnassignedIpAddressOptions(options, null), [])

  assert.equal(canCreateIpAddressAssignment({
    interfaceId: 'interface-1',
    ipAddressId: 'released-ip',
    availableIpAddressIds: ['released-ip', 'never-assigned-ip'],
    lookupReady: true,
  }), true)
  assert.equal(canCreateIpAddressAssignment({
    interfaceId: 'interface-1',
    ipAddressId: 'active-ip',
    availableIpAddressIds: ['released-ip', 'never-assigned-ip'],
    lookupReady: true,
  }), false)
  assert.equal(canCreateIpAddressAssignment({
    interfaceId: 'interface-1',
    ipAddressId: 'released-ip',
    availableIpAddressIds: ['released-ip'],
    lookupReady: false,
  }), false)
})

test('Release action is available only for active IP Assignments', () => {
  assert.equal(canReleaseIpAddressAssignment({ releasedAt: null }), true)
  assert.equal(canReleaseIpAddressAssignment({ releasedAt: '2026-01-01T00:00:00Z' }), false)
  assert.equal(canReleaseIpAddressAssignment({}), false)
})

test('Connection Create options exclude claimed and opposite-endpoint Interfaces', () => {
  const interfaceA = { value: 'interface-a', label: 'Ethernet1' }
  const interfaceB = { value: 'interface-b', label: 'Ethernet2' }
  const interfaceC = { value: 'interface-c', label: 'Ethernet3' }
  const connections = [
    {
      connectionType: 'physical',
      endedAt: null,
      endpoints: [{ interface: { id: interfaceC.value } }],
    },
    {
      connectionType: 'physical',
      endedAt: '2026-01-01T00:00:00Z',
      endpoints: [{ interface: { id: 'interface-ended' } }],
    },
    {
      connectionType: 'logical',
      endedAt: null,
      endpoints: [{ interface: { id: 'interface-logical' } }],
    },
  ]
  const claimed = getActivePhysicalConnectionInterfaceIds(connections)
  assert.deepEqual([...claimed], [interfaceC.value])

  const options = [interfaceA, interfaceB, interfaceC]
  const genericLookupOptions = [interfaceA, interfaceB, interfaceC]
  assert.equal(filterRelationRows('interfaces', genericLookupOptions), genericLookupOptions)
  const endpointAOptions = filterConnectionInterfaceOptions(options, {
    claimedInterfaceIds: claimed,
    otherInterfaceId: interfaceB.value,
  })
  const endpointBOptions = filterConnectionInterfaceOptions(options, {
    claimedInterfaceIds: claimed,
    otherInterfaceId: interfaceA.value,
  })
  assert.deepEqual(endpointAOptions, [interfaceA])
  assert.deepEqual(endpointBOptions, [interfaceB])
  assert.deepEqual(
    filterConnectionInterfaceOptions(options, { claimedInterfaceIds: claimed }),
    [interfaceA, interfaceB],
  )

  assert.equal(canCreateConnectionWithOptions({
    interfaceAId: interfaceA.value,
    interfaceBId: interfaceB.value,
    availableInterfaceIds: [interfaceA.value, interfaceB.value],
    lookupsReady: true,
  }), true)
  assert.equal(canCreateConnectionWithOptions({
    interfaceAId: interfaceA.value,
    interfaceBId: interfaceA.value,
    availableInterfaceIds: [interfaceA.value],
    lookupsReady: true,
  }), false)
  assert.equal(canCreateConnectionWithOptions({
    interfaceAId: interfaceA.value,
    interfaceBId: interfaceC.value,
    availableInterfaceIds: [interfaceA.value, interfaceB.value],
    lookupsReady: true,
  }), false)
  assert.equal(canCreateConnectionWithOptions({
    interfaceAId: interfaceA.value,
    interfaceBId: interfaceB.value,
    availableInterfaceIds: [interfaceA.value, interfaceB.value],
    lookupsReady: false,
  }), false)
})

test('Connection row actions are available only for active Physical Connections', () => {
  assert.equal(canManageConnectionActions({ connectionType: 'physical', endedAt: null }), true)
  assert.equal(canManageConnectionActions({
    connectionType: 'physical',
    endedAt: '2026-01-01T00:00:00Z',
  }), false)
  assert.equal(canManageConnectionActions({ connectionType: 'logical', endedAt: null }), false)
})

test('Inventory list requests serialize search, Site context, and valid pagination offsets', () => {
  assert.deepEqual(buildInventoryListParams('  core switch  ', 50, 100), {
    limit: 50,
    offset: 100,
    search: 'core switch',
  })
  assert.deepEqual(buildInventoryListParams('  ', 50, 0), { limit: 50, offset: 0 })
  const selectedSiteId = { value: '' }
  assert.deepEqual(buildInventoryListParams('switch', 50, 0, selectedSiteId.value), {
    limit: 50,
    offset: 0,
    search: 'switch',
  })
  selectedSiteId.value = '00000000-0000-4000-8000-000000000001'
  assert.deepEqual(buildInventoryListParams('switch', 50, 0, selectedSiteId.value), {
    limit: 50,
    offset: 0,
    search: 'switch',
    siteId: selectedSiteId.value,
  })
  selectedSiteId.value = '00000000-0000-4000-8000-000000000002'
  assert.equal(buildInventoryListParams('', 50, 0, selectedSiteId.value).siteId,
    selectedSiteId.value)
  assert.equal(getValidPageOffset(81, 50, 100), 50)
  assert.equal(getValidPageOffset(0, 50, 50), 0)
  assert.equal(getValidPageOffset(120, 50, 100), null)
})

test('Site filtering is configured for the requested inventory resources only', () => {
  for (const key of [
    'devices', 'interfaces', 'vlans', 'memberships', 'prefixes', 'addresses',
    'assignments', 'connections', 'racks', 'placements',
  ]) {
    assert.equal(inventoryResources[key].siteFiltered, true, key)
  }
  assert.equal(inventoryResources.sites.siteFiltered, undefined)
  assert.equal(inventoryResources.deviceTypes.siteFiltered, undefined)
})

test('shared Site lookup is reused, cached, refreshable, and retryable after failure', async () => {
  const siteRows = [
    { id: 'main-office-id', displayName: 'Main Office', isActive: true },
    { id: 'ahvaz-branch-id', displayName: 'Ahvaz Branch', isActive: true },
  ]
  let fetchCount = 0
  let resolveFetch
  const lookup = createSiteLookup(() => {
    fetchCount += 1
    return new Promise((resolve) => {
      resolveFetch = resolve
    })
  })

  const firstRequest = lookup.load()
  const simultaneousRequest = lookup.load()
  assert.equal(fetchCount, 0)
  await Promise.resolve()
  assert.equal(fetchCount, 1)
  resolveFetch(siteRows)
  const [firstResult, simultaneousResult] = await Promise.all([
    firstRequest,
    simultaneousRequest,
  ])
  assert.strictEqual(firstResult, siteRows)
  assert.strictEqual(simultaneousResult, siteRows)
  assert.strictEqual(await lookup.load(), siteRows)
  assert.equal(fetchCount, 1)
  assert.deepEqual(getSharedSiteOptions(firstResult), [
    { value: 'main-office-id', label: 'Main Office' },
    { value: 'ahvaz-branch-id', label: 'Ahvaz Branch' },
  ])
  assert.deepEqual(getSharedSiteOptions([
    ...siteRows,
    { id: 'inactive-id', displayName: 'Inactive Site', isActive: false },
  ]), [
    { value: 'main-office-id', label: 'Main Office' },
    { value: 'ahvaz-branch-id', label: 'Ahvaz Branch' },
  ])
  assert.throws(() => getSharedSiteOptions([{ id: 'invalid-id' }]), /invalid-site-lookup-record/)

  let retryCount = 0
  const retryableLookup = createSiteLookup(async () => {
    retryCount += 1
    if (retryCount === 1) throw new Error('lookup-failed')
    return siteRows
  })
  await assert.rejects(retryableLookup.load(), /lookup-failed/)
  assert.strictEqual(await retryableLookup.load(), siteRows)
  assert.equal(retryCount, 2)

  let refreshCount = 0
  const refreshableLookup = createSiteLookup(async () => {
    refreshCount += 1
    return siteRows
  })
  await refreshableLookup.load()
  await refreshableLookup.load({ force: true })
  assert.equal(refreshCount, 2)
})

test('forced Site refresh supersedes a pending request without allowing stale cache writes', async () => {
  const pendingResolvers = []
  let fetchCount = 0
  const lookup = createSiteLookup(() => {
    fetchCount += 1
    return new Promise((resolve) => pendingResolvers.push(resolve))
  })

  const olderRows = [{ id: 'old-id', displayName: 'Old Site', isActive: true }]
  const newerRows = [{ id: 'new-id', displayName: 'New Site', isActive: true }]
  const olderRequest = lookup.load()
  await Promise.resolve()
  const forcedRequest = lookup.load({ force: true })
  await Promise.resolve()
  assert.equal(fetchCount, 2)

  pendingResolvers[1](newerRows)
  assert.strictEqual(await forcedRequest, newerRows)
  pendingResolvers[0](olderRows)
  assert.strictEqual(await olderRequest, olderRows)
  assert.strictEqual(await lookup.load(), newerRows)
  assert.equal(fetchCount, 2)
})

test('failed forced Site refresh discards stale cache until a fresh request succeeds', async () => {
  const cachedRows = [{ id: 'old-id', displayName: 'Old Site', isActive: true }]
  const refreshedRows = [{ id: 'new-id', displayName: 'New Site', isActive: true }]
  let fetchCount = 0
  const lookup = createSiteLookup(async () => {
    fetchCount += 1
    if (fetchCount === 1) return cachedRows
    if (fetchCount === 2) throw new Error('forced-refresh-failed')
    return refreshedRows
  })

  assert.strictEqual(await lookup.load(), cachedRows)
  await assert.rejects(lookup.load({ force: true }), /forced-refresh-failed/)
  assert.strictEqual(await lookup.load(), refreshedRows)
  assert.equal(fetchCount, 3)
})

test('successful Site mutation remains successful when refresh fails, then Retry refreshes options', async () => {
  const rows = [{ id: 'site-id', displayName: 'New Site', isActive: true }]
  let fetchCount = 0
  let mutationCount = 0
  const lookup = createSiteLookup(async () => {
    fetchCount += 1
    if (fetchCount === 1) throw new Error('refresh-failed')
    return rows
  })
  const refreshErrors = []
  const outcome = await runSiteMutationWithRefresh(
    async () => { mutationCount += 1 },
    () => {},
    () => lookup.load({ force: true }),
  )

  refreshErrors.push(outcome.refreshError)
  assert.equal(mutationCount, 1)
  assert.match(refreshErrors[0].message, /refresh-failed/)

  const retriedRows = await lookup.load({ force: true })
  refreshErrors[0] = null
  assert.deepEqual(getSharedSiteOptions(retriedRows), [
    { value: 'site-id', label: 'New Site' },
  ])
  assert.equal(refreshErrors[0], null)
  assert.equal(fetchCount, 2)

  await assert.rejects(runSiteMutationWithRefresh(
    async () => { throw new Error('mutation-failed') },
    () => {},
    async () => { throw new Error('must-not-refresh') },
  ), /mutation-failed/)
})

test('Site CRUD refresh replaces selector data and failed mutations preserve a valid cache', async () => {
  let currentRows = [
    { id: 'main-office-id', displayName: 'Main Office', isActive: true },
    { id: 'ahvaz-id', displayName: 'Ahvaz Branch', isActive: true },
  ]
  let fetchCount = 0
  const lookup = createSiteLookup(async () => {
    fetchCount += 1
    return currentRows
  })
  const loadAfterSuccessfulMutation = async (mutation) => {
    await mutation()
    lookup.invalidate()
    return getSharedSiteOptions(await lookup.load({ force: true }))
  }

  assert.deepEqual(getSharedSiteOptions(await lookup.load()), [
    { value: 'main-office-id', label: 'Main Office' },
    { value: 'ahvaz-id', label: 'Ahvaz Branch' },
  ])
  currentRows = [
    ...currentRows,
    { id: 'new-site-id', displayName: 'New Site', isActive: true },
  ]
  assert.deepEqual(await loadAfterSuccessfulMutation(async () => {}), [
    { value: 'main-office-id', label: 'Main Office' },
    { value: 'ahvaz-id', label: 'Ahvaz Branch' },
    { value: 'new-site-id', label: 'New Site' },
  ])

  currentRows = currentRows.map((site) => site.id === 'new-site-id'
    ? { ...site, displayName: 'Renamed Site' }
    : site)
  assert.deepEqual(await loadAfterSuccessfulMutation(async () => {}), [
    { value: 'main-office-id', label: 'Main Office' },
    { value: 'ahvaz-id', label: 'Ahvaz Branch' },
    { value: 'new-site-id', label: 'Renamed Site' },
  ])

  currentRows = currentRows.map((site) => site.id === 'ahvaz-id'
    ? { ...site, isActive: false }
    : site)
  assert.deepEqual(await loadAfterSuccessfulMutation(async () => {}), [
    { value: 'main-office-id', label: 'Main Office' },
    { value: 'new-site-id', label: 'Renamed Site' },
  ])

  const cachedRows = await lookup.load()
  await assert.rejects(loadAfterSuccessfulMutation(async () => {
    throw new Error('site-mutation-failed')
  }), /site-mutation-failed/)
  assert.strictEqual(await lookup.load(), cachedRows)
  assert.equal(fetchCount, 4)
})

test('shared Site selection persists in the management layout and reloads the active scoped list', async () => {
  const [layout, workspace] = await Promise.all([
    readFile(new URL('../components/management/ManagementLayout.vue', import.meta.url), 'utf8'),
    readFile(new URL('../components/management/ManagementWorkspace.vue', import.meta.url), 'utf8'),
  ])
  assert.match(layout, /const selectedSiteId = ref\(''\)/)
  assert.match(layout, /provide\('management-site-filter', \{[\s\S]*?selectedSiteId,[\s\S]*?loadSites: loadSiteOptions,[\s\S]*?refreshSites: refreshSiteOptions/)
  assert.match(layout, /<RouterView\s*\/>/)
  assert.match(layout, /watch\(\s*showSiteFilter,[\s\S]*?if \(visible\) void loadSiteOptions/)
  assert.doesNotMatch(layout, /onMounted/)
  assert.match(layout, /loadSiteOptions\(\{ force: true \}\)/)
  assert.match(layout, /if \(force\) \{\s*siteRecords\.value = null/)
  assert.match(layout, /const options = getSharedSiteOptions\(sites\)[\s\S]*?siteOptionsError\.value = null/)
  assert.doesNotMatch(layout, /siteOptionsError\.value = null\s+try/)
  assert.match(layout, /siteOptions\.value = options[\s\S]*?siteLookupVersion\.value \+= 1/)
  assert.match(workspace, /inject\('management-site-filter', null\)/)
  assert.match(workspace, /siteFilter\.loadSites\(\{ force: forceSiteLookup \}\)/)
  assert.match(workspace, /watch\(\s*selectedSiteId,[\s\S]*?void loadData\(\{ resetOffset: true \}\)/)
  assert.match(workspace, /resource\.value\.siteFiltered \? selectedSiteId\.value : ''/)
  assert.match(workspace, /resourceKey\.value === 'sites'[\s\S]*?runSiteMutationWithRefresh\(\s*saveResource/)
  assert.match(workspace, /watch\(\s*\(\) => siteFilter\?\.siteLookupVersion\?\.value,[\s\S]*?syncSharedSiteRecords/)
  assert.match(workspace, /watch\(\s*\(\) => siteFilter\?\.siteOptionsError\?\.value,[\s\S]*?relationErrors\.value = \{ \.\.\.relationErrors\.value, sites: cause \}/)
  assert.match(workspace, /siteRefreshError\.value = cause/)
  assert.match(workspace, /pageKey === 'sites' && siteRefreshError/)
  assert.match(workspace, /siteLookupRefreshFailed/)
  assert.match(workspace, /async function retrySiteLookupRefresh\(\)[\s\S]*?await siteFilter\.refreshSites\(\)/)
  assert.match(workspace, /siteRefreshError\.value = null/)
  assert.match(workspace, /runSiteMutationWithRefresh\(\s*saveResource,[\s\S]*?invalidateRelationCaches\(getRelationInvalidationKeys\(mutationKey\)\)/)
  assert.match(workspace, /\(\) => siteFilter\?\.refreshSites\?\.\(\)/)
})

test('form payloads validate required fields and numeric bounds', () => {
  const fields = inventoryResources.vlans.create
  const validValues = {
    siteId: '00000000-0000-4000-8000-000000000001',
    vlanNumber: '4094',
    name: 'Transit',
    description: '',
  }
  assert.deepEqual(
    buildFormPayload(fields, validValues),
    {
      siteId: '00000000-0000-4000-8000-000000000001',
      vlanNumber: 4094,
      name: 'Transit',
    },
  )
  assert.equal(
    buildFormPayload(fields, { ...validValues, vlanNumber: '1' }).vlanNumber,
    1,
  )
  assert.throws(
    () => buildFormPayload(fields, { siteId: '', vlanNumber: '', name: '' }),
    /required:siteId/,
  )
  for (const vlanNumber of ['0', '4095', '1.5', 'not-a-number']) {
    assert.throws(
      () => buildFormPayload(fields, { ...validValues, vlanNumber }),
      /invalid-number:vlanNumber/,
    )
  }
  assert.throws(
    () => buildFormPayload(fields, { ...validValues, vlanNumber: '' }),
    /required:vlanNumber/,
  )
  assert.throws(
    () => buildFormPayload(fields, {
      siteId: 'not-a-uuid',
      vlanNumber: '10',
      name: 'Transit',
    }),
    /invalid-uuid:siteId/,
  )
})

test('patch payloads include only changed fields and reject empty updates', () => {
  const fields = inventoryResources.devices.update
  const values = { name: 'Edge', hostname: '', manufacturer: '' }
  assert.deepEqual(buildFormPayload(fields, values, new Set(['name']), { patch: true }), {
    name: 'Edge',
  })
  assert.deepEqual(
    buildFormPayload(fields, values, new Set(['hostname']), { patch: true }),
    { hostname: null },
  )
  assert.throws(
    () => buildFormPayload(fields, values, new Set(), { patch: true }),
    /no-changes/,
  )
})

test('Device status options match the Admin and Network Engineer permissions', () => {
  const [statusField] = inventoryResources.devices.actionFields
  const [adminField] = getRoleScopedFields([statusField], 'admin')
  const [engineerField] = getRoleScopedFields([statusField], 'network-engineer')

  assert.deepEqual(adminField.options, ['active', 'inactive', 'maintenance'])
  assert.deepEqual(engineerField.options, ['active', 'maintenance'])
  assert.deepEqual(
    buildFormPayload([adminField], { status: 'inactive' }),
    { status: 'inactive' },
  )
  assert.throws(
    () => buildFormPayload([engineerField], { status: 'inactive' }),
    /invalid-choice:status/,
  )
  assert.deepEqual(
    buildFormPayload([engineerField], { status: 'maintenance' }),
    { status: 'maintenance' },
  )
})

test('management config limits reports to the supported nine report collections', () => {
  assert.deepEqual(reports.map(({ key }) => key), [
    'sites', 'devices', 'interfaces', 'vlans', 'prefixes', 'addresses',
    'racks', 'placements', 'connections',
  ])
  assert.equal(inventoryResources.memberships.remove, true)
  assert.equal(inventoryResources.sites.actions[0].key, 'deactivate')
})

test('Device Types workspace supports role-scoped CRUD and immutable codes', () => {
  const config = inventoryResources.deviceTypes
  assert.equal(config.path, '/device-types')
  assert.equal(config.key, 'deviceTypes')
  assert.deepEqual(config.columns, ['code', 'displayName', 'isActive'])
  assert.deepEqual(config.detailFields, ['code', 'displayName', 'isActive', 'createdAt', 'updatedAt'])
  assert.deepEqual(config.create.map(({ key }) => key), ['code', 'displayName'])
  assert.deepEqual(config.update.map(({ key }) => key), ['displayName'])
  assert.deepEqual(
    buildFormPayload(config.create, { code: 'switch', displayName: 'Switch' }),
    { code: 'switch', displayName: 'Switch' },
  )
  assert.deepEqual(
    buildFormPayload(config.update, { code: 'changed', displayName: 'Core switch' }, new Set(['displayName']), { patch: true }),
    { displayName: 'Core switch' },
  )
  assert.deepEqual(config.actions, [{
    key: 'deactivate', method: 'post', suffix: 'deactivate', titleKey: 'deactivate', body: {},
  }])
})

test('Device Types are visible to all roles but only writable by Admin', () => {
  const page = managementPages.find(({ name }) => name === 'app-device-types')
  assert.equal(page.path, 'device-types')
  assert.equal(page.titleKey, 'management.deviceTypes')
  assert.deepEqual(page.allowedRoles, ['admin', 'network-engineer', 'viewer'])
  assert.equal(managementPageKeys[page.name], 'deviceTypes')
  assert.equal(isResourceWritable('admin', inventoryResources.deviceTypes), true)
  assert.equal(isResourceWritable('network-engineer', inventoryResources.deviceTypes), false)
  assert.equal(isResourceWritable('viewer', inventoryResources.deviceTypes), false)
  assert.equal(isResourceWritable('network-engineer', inventoryResources.devices), true)
  assert.equal(isResourceWritable('viewer', inventoryResources.devices), false)
})

test('Device creation choices exclude inactive Device Types without filtering other relations', () => {
  const active = { id: 'active', isActive: true }
  const inactive = { id: 'inactive', isActive: false }
  const deviceTypeField = inventoryResources.devices.create.find(({ key }) => key === 'deviceTypeId')
  assert.equal(deviceTypeField.relation, 'deviceTypes')
  assert.equal(relations.deviceTypes.path, '/device-types/lookup')
  assert.deepEqual(filterRelationRows('deviceTypes', [active, inactive]), [active])
  const sites = [{ id: 'site-inactive', isActive: false }]
  assert.equal(filterRelationRows('sites', sites), sites)
})

test('Create parent options exclude inactive Sites and Devices only in their intended forms', () => {
  const activeSite = { id: 'site-active', isActive: true }
  const inactiveSite = { id: 'site-inactive', isActive: false }
  const activeDevice = { id: 'device-active', status: 'active' }
  const maintenanceDevice = { id: 'device-maintenance', status: 'maintenance' }
  const inactiveDevice = { id: 'device-inactive', status: 'inactive' }

  assert.equal(isCreateParentRelation('devices', 'sites'), true)
  assert.equal(isCreateParentRelation('interfaces', 'devices'), true)
  assert.equal(isCreateParentRelation('prefixes', 'sites'), false)
  assert.equal(isCreateParentRelation('devices', 'deviceTypes'), false)
  assert.deepEqual(filterCreateRelationRows('devices', 'sites', [activeSite, inactiveSite]), [activeSite])
  assert.deepEqual(filterCreateRelationRows('interfaces', 'devices', [
    activeDevice,
    maintenanceDevice,
    inactiveDevice,
  ]), [activeDevice])

  const allSites = [activeSite, inactiveSite]
  const allDevices = [activeDevice, maintenanceDevice, inactiveDevice]
  assert.equal(filterCreateRelationRows('sites', 'sites', allSites), allSites)
  assert.equal(filterCreateRelationRows(null, 'sites', allSites), allSites)
  assert.equal(filterCreateRelationRows('reports', 'devices', allDevices), allDevices)
  assert.equal(filterCreateRelationRows(null, 'devices', allDevices), allDevices)
  assert.equal(filterCreateRelationRows('interfaces', 'sites', allSites), allSites)
  assert.equal(filterRelationRows('sites', allSites), allSites)
  assert.equal(filterRelationRows('devices', allDevices), allDevices)
})

test('Inventory relation choices use unpaginated lookup endpoints', () => {
  for (const name of ['sites', 'devices', 'deviceTypes', 'interfaces', 'prefixes', 'addresses', 'vlans', 'racks']) {
    assert.match(relations[name].path, /\/lookup$/)
  }
  assert.equal(relations.connections.path, '/connections/lookup')
  assert.equal(relations.connections.key, 'connections')
})

test('Device creation requires a successfully loaded active Device Type selection', () => {
  const activeOptions = [{ value: 'active', label: 'Switch' }]
  assert.deepEqual(getDeviceTypeCreateState({ pending: true }), {
    state: 'loading',
    canSubmit: false,
  })
  assert.deepEqual(getDeviceTypeCreateState({ error: new Error('offline') }), {
    state: 'error',
    canSubmit: false,
  })
  assert.deepEqual(getDeviceTypeCreateState({ loaded: true }), {
    state: 'empty',
    canSubmit: false,
  })
  assert.deepEqual(getDeviceTypeCreateState({ loaded: true, activeOptions }), {
    state: 'ready',
    canSubmit: false,
  })
  assert.deepEqual(getDeviceTypeCreateState({
    loaded: true,
    activeOptions,
    selectedId: 'inactive',
  }), {
    state: 'ready',
    canSubmit: false,
  })
  assert.deepEqual(getDeviceTypeCreateState({
    loaded: true,
    activeOptions,
    selectedId: 'active',
  }), {
    state: 'ready',
    canSubmit: true,
  })
})

test('all inventory resource paths use the backend id field', () => {
  const record = { id: '00000000-0000-4000-8000-000000000001' }
  for (const resource of Object.values(inventoryResources)) {
    assert.equal(resource.idKey, 'id')
    assert.ok(resource.detailFields.every((field) => !/id|password|hash|secret|token/i.test(field)))
    assert.equal(
      buildResourcePath(resource, record),
      `${resource.path}/${record.id}`,
    )
  }
  assert.throws(
    () => buildResourcePath(inventoryResources.sites, { siteId: record.id }),
    /missing-resource-id/,
  )
})

test('resource detail, update, and lifecycle route families preserve ids and suffixes', () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const expected = [
    ['sites', 'deactivate', 'post', `/sites/${id}/deactivate`],
    ['devices', 'status', 'patch', `/devices/${id}/status`],
    ['prefixes', 'replace', 'post', `/network-prefixes/${id}/replace`],
    ['prefixes', 'retire', 'post', `/network-prefixes/${id}/retire`],
    ['assignments', 'release', 'post', `/interface-ip-assignments/${id}/release`],
    ['placements', 'end', 'post', `/rack-placements/${id}/end`],
    ['connections', 'end', 'post', `/connections/${id}/end`],
    ['memberships', null, 'delete', `/interface-vlan-memberships/${id}`],
  ]

  for (const [resourceKey, actionKey, method, path] of expected) {
    const config = inventoryResources[resourceKey]
    const action = actionKey ? config.actions.find(({ key }) => key === actionKey) : null
    const suffix = action?.suffix ?? ''
    assert.equal(buildResourcePath(config, { id }, suffix), path)
    if (action) assert.equal(action.method, method)
    else {
      assert.equal(method, 'delete')
      assert.equal(config.remove, true)
    }
  }
  assert.equal(buildResourcePath(inventoryResources.devices, { id }), `/devices/${id}`)
  assert.equal(buildRecordPath('/users', { id }), `/users/${id}`)
  assert.equal(buildRecordPath('/audit-logs', { id }), `/audit-logs/${id}`)
  assert.equal(buildRecordPath('/users', { id }, 'role'), `/users/${id}/role`)
  assert.equal(buildRecordPath('/users', { id }, 'password'), `/users/${id}/password`)
  assert.equal(buildRecordPath('/users', { id }, 'revoke-sessions'), `/users/${id}/revoke-sessions`)
})

test('client format validation mirrors established email, MAC, and timestamp rules', () => {
  const emailField = [{ key: 'email', type: 'text', required: true, validation: 'email' }]
  assert.equal(buildFormPayload(emailField, { email: '  ADMIN@example.test ' }).email, '  ADMIN@example.test ')
  assert.throws(
    () => buildFormPayload(emailField, { email: 'not-an-email' }),
    /invalid-format:email/,
  )

  const macField = inventoryResources.interfaces.create.find(({ key }) => key === 'macAddress')
  assert.equal(
    buildFormPayload([macField], { macAddress: 'aa:bb:cc:dd:ee:ff' }).macAddress,
    'aa:bb:cc:dd:ee:ff',
  )
  assert.throws(
    () => buildFormPayload([macField], { macAddress: 'aa:bb:cc:dd:ee:gg' }),
    /invalid-format:macAddress/,
  )

  const reportTimestamp = [{ key: 'asOf', type: 'timestamp' }]
  const auditTimestamp = [{ key: 'from', type: 'timestamp', validation: 'auditTimestamp' }]
  assert.equal(
    buildFormPayload(reportTimestamp, { asOf: '2024-02-29T12:30:45.123456+15:59' }).asOf,
    '2024-02-29T12:30:45.123456+15:59',
  )
  assert.throws(
    () => buildFormPayload(reportTimestamp, { asOf: '2023-02-29T12:30:45Z' }),
    /invalid-format:asOf/,
  )
  assert.equal(
    buildFormPayload(auditTimestamp, { from: '2024-02-29T12:30:45.123+23:59' }).from,
    '2024-02-29T12:30:45.123+23:59',
  )
  assert.throws(
    () => validateFieldValue(auditTimestamp[0], '2024-02-29T12:30:45.1234+23:59'),
    /invalid-format:from/,
  )
})

test('pagination ranges use only the number of records actually returned', () => {
  assert.deepEqual(buildPageRange(0, 50), { start: 1, end: 50 })
  assert.deepEqual(buildPageRange(100, 7), { start: 101, end: 107 })
  assert.deepEqual(buildPageRange(100, 0), { start: 0, end: 0 })
})

test('pagination state follows report totals and preserves hasMore contracts', () => {
  assert.deepEqual(getPaginationState({ limit: 50, offset: 0, total: 130 }, 0), {
    hasPrevious: false,
    hasNext: true,
  })
  assert.deepEqual(getPaginationState({ limit: 50, offset: 50, total: 130 }, 50), {
    hasPrevious: true,
    hasNext: true,
  })
  assert.deepEqual(getPaginationState({ limit: 50, offset: 100, total: 130 }, 100), {
    hasPrevious: true,
    hasNext: false,
  })
  assert.deepEqual(getPaginationState({ limit: 50, offset: 0, total: 0 }, 0), {
    hasPrevious: false,
    hasNext: false,
  })
  assert.deepEqual(getPaginationState({ limit: 50, offset: 50, total: 73 }, 50), {
    hasPrevious: true,
    hasNext: false,
  })
  assert.deepEqual(getPaginationState({ limit: 50, offset: 50, hasMore: true }, 50), {
    hasPrevious: true,
    hasNext: true,
  })
  assert.deepEqual(getPaginationState({ limit: 50, offset: 100, hasMore: false }, 100), {
    hasPrevious: true,
    hasNext: false,
  })
  assert.deepEqual(getPaginationState({ limit: 50, offset: 100, total: 75, hasMore: true }, 100), {
    hasPrevious: true,
    hasNext: false,
  })
  assert.deepEqual(getPaginationState({ limit: 50, offset: 0, total: '9007199254740993' }, 0), {
    hasPrevious: false,
    hasNext: true,
  })
})

test('pagination state fails closed for invalid limits and offsets', () => {
  const invalidLimits = [
    0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '50', null, undefined,
  ]
  for (const limit of invalidLimits) {
    assert.deepEqual(
      getPaginationState({ limit, offset: 50, total: 130, hasMore: true }, 50),
      { hasPrevious: false, hasNext: false },
      `limit ${String(limit)} must disable both directions`,
    )
  }

  const invalidOffsets = [
    -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '50', Number.NaN, null, undefined,
  ]
  for (const offset of invalidOffsets) {
    assert.deepEqual(
      getPaginationState({ limit: 50, offset: 50, total: 130, hasMore: true }, offset),
      { hasPrevious: false, hasNext: false },
      `offset ${String(offset)} must disable both directions`,
    )
  }
})

test('invalid provided totals never fall back to hasMore', () => {
  const invalidTotals = [
    -1, '-1', '', 1.5, '1.5', 'not-a-number',
    Number.MAX_SAFE_INTEGER + 1, null, undefined,
  ]
  for (const total of invalidTotals) {
    assert.deepEqual(
      getPaginationState({ limit: 50, offset: 50, total, hasMore: true }, 50),
      { hasPrevious: true, hasNext: false },
      `total ${String(total)} must not enable Next`,
    )
  }
})

test('pagination fallback enables Previous only for a valid positive offset', () => {
  assert.deepEqual(getPaginationState({ limit: 50, hasMore: true }, 0), {
    hasPrevious: false,
    hasNext: true,
  })
  assert.deepEqual(getPaginationState({ limit: 50, hasMore: false }, 0), {
    hasPrevious: false,
    hasNext: false,
  })
  assert.deepEqual(getPaginationState({ limit: 50, hasMore: true }, 50), {
    hasPrevious: true,
    hasNext: true,
  })
  assert.deepEqual(getPaginationState({ limit: 50, hasMore: false }, 50), {
    hasPrevious: true,
    hasNext: false,
  })
})

test('failed page rollback applies only to the still-current request and valid success offset', () => {
  assert.equal(getPageFailureRollbackOffset({
    requestKey: 'reports:devices:offset-50',
    currentKey: 'reports:devices:offset-50',
    lastSuccessfulOffset: 0,
  }), 0)
  assert.equal(getPageFailureRollbackOffset({
    requestKey: 'reports:devices:offset-50',
    currentKey: 'reports:sites:offset-0',
    lastSuccessfulOffset: 0,
  }), null)
  assert.equal(getPageFailureRollbackOffset({
    requestKey: 'reports:devices:offset-50',
    currentKey: 'reports:devices:offset-50',
    lastSuccessfulOffset: '0',
  }), null)
})

test('request freshness requires both the latest request and current selection', () => {
  assert.equal(isCurrentRequest(3, 3, 'reports:devices:offset-50', 'reports:devices:offset-50'), true)
  assert.equal(isCurrentRequest(2, 3, 'reports:devices:offset-50', 'reports:devices:offset-50'), false)
  assert.equal(isCurrentRequest(3, 3, 'reports:devices:offset-0', 'reports:devices:offset-50'), false)
})

test('membership removal outcomes remain reportable after selection changes', () => {
  assert.deepEqual(getMembershipOperationOutcome(true, true), {
    noticeType: 'success',
    refreshOriginal: true,
  })
  assert.deepEqual(getMembershipOperationOutcome(false, true), {
    noticeType: 'success',
    refreshOriginal: false,
  })
  assert.deepEqual(getMembershipOperationOutcome(true, false), {
    noticeType: 'error',
    refreshOriginal: false,
  })
  assert.deepEqual(getMembershipOperationOutcome(false, false), {
    noticeType: 'error',
    refreshOriginal: false,
  })
})

test('relation cache invalidation targets only datasets affected by mutations', () => {
  assert.deepEqual(getRelationInvalidationKeys('sites:create'), ['sites'])
  assert.deepEqual(getRelationInvalidationKeys('sites:update'), [
    'sites', 'devices', 'interfaces', 'prefixes', 'addresses', 'vlans', 'racks',
  ])
  assert.deepEqual(getRelationInvalidationKeys('deviceTypes:create'), ['deviceTypes'])
  assert.deepEqual(getRelationInvalidationKeys('deviceTypes:update'), ['deviceTypes'])
  assert.deepEqual(getRelationInvalidationKeys('deviceTypes:deactivate'), ['deviceTypes'])
  assert.deepEqual(getRelationInvalidationKeys('sites:deactivate'), [
    'sites', 'devices', 'interfaces', 'prefixes', 'addresses', 'vlans', 'racks',
  ])
  assert.deepEqual(getRelationInvalidationKeys('devices:status'), [
    'devices', 'interfaces', 'addresses', 'vlans',
  ])
  assert.deepEqual(getRelationInvalidationKeys('interfaces:update'), [
    'interfaces', 'addresses', 'vlans',
  ])
  assert.deepEqual(getRelationInvalidationKeys('prefixes:replace'), ['prefixes', 'addresses'])
  assert.deepEqual(getRelationInvalidationKeys('assignments:release'), ['addresses'])
  assert.deepEqual(getRelationInvalidationKeys('assignments:create'), ['addresses'])
  assert.deepEqual(getRelationInvalidationKeys('vlans:update'), ['vlans'])
  assert.deepEqual(getRelationInvalidationKeys('memberships:create'), ['vlans'])
  assert.deepEqual(getRelationInvalidationKeys('memberships:update'), ['vlans'])
  assert.deepEqual(getRelationInvalidationKeys('memberships:remove'), ['vlans'])
  assert.deepEqual(getRelationInvalidationKeys('racks:create'), ['racks'])
  assert.deepEqual(getRelationInvalidationKeys('connections:create'), ['connections'])
  assert.deepEqual(getRelationInvalidationKeys('connections:end'), ['connections'])
  assert.deepEqual(getRelationInvalidationKeys('connections:update'), [])
  assert.deepEqual(getRelationInvalidationKeys('users:role'), [])
  assert.deepEqual(getRelationInvalidationKeys('toString'), [])
})

test('relation request generations reject stale responses after invalidation and retry', () => {
  const generations = new Map()
  const originalRequest = nextRequestGeneration(generations, 'prefixes')
  assert.equal(isLatestRelationRequest(originalRequest, generations.get('prefixes')), true)

  const invalidation = nextRequestGeneration(generations, 'prefixes')
  assert.equal(isLatestRelationRequest(originalRequest, generations.get('prefixes')), false)

  const retryRequest = nextRequestGeneration(generations, 'prefixes')
  assert.equal(isLatestRelationRequest(invalidation, generations.get('prefixes')), false)
  assert.equal(isLatestRelationRequest(retryRequest, generations.get('prefixes')), true)
})

test('relation lookup state distinguishes retryable, loading, failed, empty, and ready', () => {
  assert.equal(getRelationLookupState(), 'unavailable')
  assert.equal(getRelationLookupState({ pending: true }), 'loading')
  assert.equal(getRelationLookupState({ error: new Error('offline') }), 'error')
  assert.equal(getRelationLookupState({ loaded: true }), 'empty')
  assert.equal(getRelationLookupState({ loaded: true, itemCount: 2 }), 'ready')
  assert.equal(getRelationLookupState({ pending: true, error: new Error('offline') }), 'loading')
})

test('English and Persian dictionaries contain the shared management enum labels', () => {
  const enumValues = [
    'active', 'inactive', 'maintenance', 'enabled', 'disabled', 'access', 'trunk',
    'tagged', 'native', 'physical', 'logical', 'verified', 'unverified',
  ]
  for (const locale of ['en', 'fa']) {
    for (const value of enumValues) {
      assert.ok(translations[locale].management.values[value], `${locale}: ${value}`)
    }
    assert.ok(translations[locale].management.membershipRemovalFailed)
    assert.ok(translations[locale].management.membershipContinuesAfterNavigation)
    assert.ok(translations[locale].management.relationUnavailable)
    assert.ok(translations[locale].management.deviceTypes)
    assert.ok(translations[locale].management.entities.deviceTypes)
    assert.ok(translations[locale].management.noActiveDeviceTypes)
    assert.ok(translations[locale].management.deviceTypesLoadFailed)
    assert.ok(translations[locale].management.noActiveSites)
    assert.ok(translations[locale].management.noActiveDevices)
    assert.ok(translations[locale].management.createRelationLoadFailed)
  }
})
