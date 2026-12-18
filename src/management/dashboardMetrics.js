const dashboardMetricDefinitions = Object.freeze([
  {
    key: 'inventory',
    metrics: [
      ['sitesTotal', 'sites.total'],
      ['sitesActive', 'sites.active'],
      ['sitesInactive', 'sites.inactive'],
      ['devicesTotal', 'devices.total'],
      ['devicesActive', 'devices.active'],
      ['devicesInactive', 'devices.inactive'],
      ['devicesMaintenance', 'devices.maintenance'],
      ['interfacesTotal', 'interfaces.total'],
      ['interfacesEnabled', 'interfaces.administrativeEnabled'],
      ['interfacesDisabled', 'interfaces.administrativeDisabled'],
    ],
  },
  {
    key: 'ipam',
    metrics: [
      ['prefixesTotal', 'ipam.prefixes.total'],
      ['prefixesActive', 'ipam.prefixes.active'],
      ['prefixesRetired', 'ipam.prefixes.retired'],
      ['ipAddressesTotal', 'ipam.ipAddresses.total'],
      ['ipAddressesAssigned', 'ipam.ipAddresses.assigned'],
      ['ipAddressesUnassigned', 'ipam.ipAddresses.unassigned'],
    ],
  },
  {
    key: 'vlan',
    metrics: [
      ['vlansTotal', 'vlans.total'],
      ['membershipsTotal', 'vlans.memberships.total'],
      ['membershipsAccess', 'vlans.memberships.byMembershipMode.access'],
      ['membershipsTagged', 'vlans.memberships.byMembershipMode.tagged'],
      ['membershipsNative', 'vlans.memberships.byMembershipMode.native'],
    ],
  },
  {
    key: 'rackCapacity',
    metrics: [
      ['racksTotal', 'racks.total'],
      ['rackTotalCapacityUnits', 'racks.totalCapacityUnits'],
      ['rackOccupiedUnits', 'racks.occupiedUnits'],
      ['rackAvailableUnits', 'racks.availableUnits'],
    ],
  },
  {
    key: 'connections',
    metrics: [
      ['physicalConnectionsTotal', 'connections.physical.total'],
      ['physicalConnectionsActive', 'connections.physical.notEnded'],
      ['physicalConnectionsEnded', 'connections.physical.ended'],
      ['logicalConnectionsTotal', 'connections.logical.total'],
      ['logicalConnectionsActive', 'connections.logical.notEnded'],
      ['logicalConnectionsEnded', 'connections.logical.ended'],
    ],
  },
])

function getPathValue(value, path) {
  return path.split('.').reduce((current, key) => current?.[key], value)
}

export function getDashboardMetricGroups(dashboard) {
  if (!dashboard || typeof dashboard !== 'object') return []

  return dashboardMetricDefinitions.map(({ key, metrics }) => ({
    key,
    metrics: metrics.flatMap(([metricKey, path]) => {
      const value = getPathValue(dashboard, path)
      return value === undefined || value === null
        ? []
        : [{ key: metricKey, value }]
    }),
  })).filter(({ metrics }) => metrics.length > 0)
}

export function formatDashboardMetric(value, locale) {
  const formatter = new Intl.NumberFormat(locale)
  if (typeof value === 'string' && /^\d+$/u.test(value)) {
    return formatter.format(BigInt(value))
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return formatter.format(value)
  }
  return String(value)
}

export function formatDashboardTimestamp(value, locale) {
  const timestamp = new Date(value)
  if (!Number.isFinite(timestamp.getTime())) return null

  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp)
}

const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i

export function formatIsoTimestamp(value, locale) {
  if (typeof value !== 'string' || !ISO_TIMESTAMP_PATTERN.test(value)) return null
  return formatDashboardTimestamp(value, locale)
}
