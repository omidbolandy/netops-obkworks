export function getTopologySiteRank(site) {
  const code = String(site?.code ?? '').toLowerCase()
  const name = String(site?.displayName ?? '').toLowerCase()
  if (code === 'ahv' || name.includes('ahvaz')) return 0
  if (code === 'mno' || code === 'main' || name.includes('main office')) return 1
  return 2
}

export function getTopologyDeviceRank(device) {
  const type = String(device?.deviceType?.code ?? device?.deviceType?.displayName ?? '').toLowerCase()
  if (type.includes('firewall') || type.includes('router')) return 0
  if (type.includes('switch')) return 1
  if (type.includes('server') || type.includes('access point') || type.includes('ap')) return 2
  return 3
}

export function buildTopologyLayout(topology) {
  const data = topology ?? {}
  const sites = Array.isArray(data.sites) ? [...data.sites] : []
  const devices = Array.isArray(data.devices) ? data.devices : []
  const interfaces = Array.isArray(data.interfaces) ? data.interfaces : []
  const physicalEdges = Array.isArray(data.physicalEdges) ? data.physicalEdges : []

  const orderedSites = sites
    .filter((site) => typeof site?.id === 'string')
    .sort((left, right) => {
      const rankDifference = getTopologySiteRank(left) - getTopologySiteRank(right)
      if (rankDifference !== 0) return rankDifference
      return String(left.code ?? left.displayName ?? '').localeCompare(String(right.code ?? right.displayName ?? ''))
    })

  const rankBySite = new Map()
  orderedSites.forEach((site, index) => rankBySite.set(site.id, index))

  const nodes = []
  for (const site of orderedSites) {
    const siteDevices = devices
      .filter((device) => device?.site?.id === site.id)
      .sort((left, right) => {
        const rankDifference = getTopologyDeviceRank(left) - getTopologyDeviceRank(right)
        if (rankDifference !== 0) return rankDifference
        return String(left.name ?? '').localeCompare(String(right.name ?? ''))
      })

    const siteIndex = rankBySite.get(site.id) ?? 0
    siteDevices.forEach((device, deviceIndex) => {
      nodes.push({
        id: device.id,
        type: 'device',
        position: { x: siteIndex * 420, y: 120 + deviceIndex * 150 },
        data: {
          label: device.name,
          name: device.name,
          siteName: site.displayName ?? site.code,
          deviceType: device.deviceType?.displayName ?? device.deviceType?.code ?? null,
          status: device.status,
        },
      })
    })
  }

  const deviceIds = new Set(nodes.map((node) => node.id))
  const interfaceIds = new Set(interfaces.map((item) => item?.id).filter(Boolean))
  const edgeMap = new Map()

  for (const edge of physicalEdges) {
    if (!edge?.id || !Array.isArray(edge.endpoints) || edge.endpoints.length !== 2) continue
    const endpointA = edge.endpoints.find((endpoint) => endpoint.role === 'A')
    const endpointB = edge.endpoints.find((endpoint) => endpoint.role === 'B')
    if (!endpointA || !endpointB) continue

    const sourceDeviceId = endpointA.device?.id
    const targetDeviceId = endpointB.device?.id
    const interfaceAId = endpointA.interface?.id
    const interfaceBId = endpointB.interface?.id
    if (!sourceDeviceId || !targetDeviceId || sourceDeviceId === targetDeviceId) continue
    if (!deviceIds.has(sourceDeviceId) || !deviceIds.has(targetDeviceId)) continue

    const key = [sourceDeviceId, targetDeviceId].sort().join(':') + ':' + edge.id
    if (edgeMap.has(key)) continue

    if (edge.verificationStatus !== 'verified' && edge.verificationStatus !== 'unverified') continue
    const verificationStatus = edge.verificationStatus
    edgeMap.set(key, {
      id: edge.id,
      source: sourceDeviceId,
      target: targetDeviceId,
      type: 'smoothstep',
      animated: false,
      style: {
        stroke: '#2563eb',
        strokeWidth: 2,
        strokeDasharray: verificationStatus === 'verified' ? undefined : '8 6',
      },
      data: {
        verificationStatus,
        endpoints: edge.endpoints,
        interfaceAId,
        interfaceBId,
        hasInterfaceLabels: interfaceIds.has(interfaceAId) || interfaceIds.has(interfaceBId),
      },
    })
  }

  return {
    nodes,
    edges: [...edgeMap.values()],
  }
}

export function validateTopologyPayload(payload) {
  if (!payload || typeof payload !== 'object') return false
  if (!Array.isArray(payload.sites) || !Array.isArray(payload.devices)
    || !Array.isArray(payload.interfaces) || !Array.isArray(payload.physicalEdges)) {
    return false
  }
  return true
}

const DEVICE_DETAIL_KEYS = Object.freeze([
  'device',
  'interfaces',
  'assignments',
  'memberships',
  'placements',
])

export function createTopologyDetailLoader(api, onChange = () => {}) {
  const pendingRequests = new Map()
  let state = {
    deviceId: null,
    details: {},
    pending: {},
    errors: {},
  }

  function publish() {
    onChange({
      deviceId: state.deviceId,
      details: { ...state.details },
      pending: { ...state.pending },
      errors: { ...state.errors },
    })
  }

  function readResponse(key, response, deviceId) {
    if (key === 'device') {
      if (!response?.device
        || typeof response.device !== 'object'
        || Array.isArray(response.device)
        || response.device.id !== deviceId) {
        throw new Error('Invalid device detail response')
      }
      return response.device
    }

    const collectionKey = {
      interfaces: 'interfaces',
      assignments: 'interfaceIpAssignments',
      memberships: 'interfaceVlanMemberships',
      placements: 'rackPlacements',
    }[key]
    const rows = response?.[collectionKey]
    if (!Array.isArray(rows)) throw new Error('Invalid topology detail response')

    const matchesDevice = {
      interfaces: (row) => row?.device?.id === deviceId,
      assignments: (row) => row?.interface?.device?.id === deviceId,
      memberships: (row) => row?.interface?.device?.id === deviceId,
      placements: (row) => row?.device?.id === deviceId,
    }[key]
    return rows.filter(matchesDevice)
  }

  function request(key, deviceId) {
    const requestKey = `${deviceId}:${key}`
    if (pendingRequests.has(requestKey)) {
      state.pending[key] = true
      publish()
      return pendingRequests.get(requestKey)
    }

    state.pending[key] = true
    publish()
    const operation = Promise.resolve()
      .then(() => {
        if (key === 'device') return api.get(`/devices/${deviceId}`)
        const path = {
          interfaces: '/interfaces/lookup',
          assignments: '/interface-ip-assignments/lookup',
          memberships: '/interface-vlan-memberships/lookup',
          placements: '/rack-placements/lookup',
        }[key]
        return api.get(path)
      })
      .then((response) => {
        if (state.deviceId === deviceId) {
          state.details[key] = readResponse(key, response, deviceId)
          delete state.errors[key]
          publish()
        }
      })
      .catch(() => {
        if (state.deviceId === deviceId) {
          state.errors[key] = true
          publish()
        }
      })
      .finally(() => {
        pendingRequests.delete(requestKey)
        if (state.deviceId === deviceId) {
          delete state.pending[key]
          publish()
        }
      })

    pendingRequests.set(requestKey, operation)
    return operation
  }

  function load(deviceId, { failedOnly = false, keys = null } = {}) {
    if (state.deviceId !== deviceId) {
      state = { deviceId, details: {}, pending: {}, errors: {} }
      publish()
    }
    const requestedKeys = Array.isArray(keys)
      ? DEVICE_DETAIL_KEYS.filter((key) => keys.includes(key))
      : failedOnly
        ? DEVICE_DETAIL_KEYS.filter((key) => state.errors[key])
        : DEVICE_DETAIL_KEYS
    return Promise.all(requestedKeys.map((key) => request(key, deviceId)))
  }

  return Object.freeze({ load })
}
