import { withReadOnlyTransaction } from '../database/connection.js'
import { createTopologyRepository } from '../repositories/topologyRepository.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const VERIFICATION_STATUSES = new Set(['verified', 'unverified'])

function safeUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

function toSafeSite(row) {
  if (!safeUuid(row.id) || typeof row.code !== 'string' || typeof row.display_name !== 'string') {
    return null
  }
  return Object.freeze({
    id: row.id,
    code: row.code,
    displayName: row.display_name,
    isActive: typeof row.is_active === 'boolean' ? row.is_active : null,
  })
}

function toSafeDevice(row) {
  if (
    !safeUuid(row.id)
    || !safeUuid(row.site_id)
    || typeof row.name !== 'string'
  ) {
    return null
  }

  const deviceType = safeUuid(row.device_type_id)
    && typeof row.device_type_code === 'string'
    && typeof row.device_type_display_name === 'string'
    ? Object.freeze({
      id: row.device_type_id,
      code: row.device_type_code,
      displayName: row.device_type_display_name,
    })
    : null

  const site = typeof row.site_code === 'string' && typeof row.site_display_name === 'string'
    ? Object.freeze({
      id: row.site_id,
      code: row.site_code,
      displayName: row.site_display_name,
      isActive: typeof row.site_is_active === 'boolean' ? row.site_is_active : null,
    })
    : null

  return Object.freeze({
    id: row.id,
    name: row.name,
    status: typeof row.status === 'string' ? row.status : null,
    deviceType,
    site,
  })
}

function toSafeInterface(row) {
  if (
    !safeUuid(row.id)
    || !safeUuid(row.site_id)
    || !safeUuid(row.device_id)
    || typeof row.name !== 'string'
  ) {
    return null
  }
  return Object.freeze({
    id: row.id,
    name: row.name,
    deviceId: row.device_id,
    siteId: row.site_id,
  })
}

function toSafeEdge(connectionId, rows) {
  if (
    !safeUuid(connectionId)
    || !Array.isArray(rows)
    || rows.length !== 2
    || !VERIFICATION_STATUSES.has(rows[0].verification_status)
    || rows.some((row) => row.verification_status !== rows[0].verification_status)
  ) {
    return null
  }

  const roles = new Set(rows.map((row) => row.endpoint_role))
  const interfaceIds = new Set(rows.map((row) => row.interface_id))
  if (!roles.has('A') || !roles.has('B') || roles.size !== 2 || interfaceIds.size !== 2) {
    return null
  }
  if (rows[0].interface_id === rows[1].interface_id) {
    return null
  }

  const endpoints = rows.map((row) => {
    if (
      row.endpoint_role !== 'A'
      && row.endpoint_role !== 'B'
    ) {
      return null
    }
    if (
      !safeUuid(row.interface_id)
      || typeof row.interface_name !== 'string'
      || !safeUuid(row.device_id)
      || typeof row.device_name !== 'string'
      || !safeUuid(row.site_id)
      || typeof row.site_code !== 'string'
      || typeof row.site_display_name !== 'string'
    ) {
      return null
    }
    return Object.freeze({
      role: row.endpoint_role,
      interface: Object.freeze({
        id: row.interface_id,
        name: row.interface_name,
      }),
      device: Object.freeze({
        id: row.device_id,
        name: row.device_name,
        site: Object.freeze({
          id: row.site_id,
          code: row.site_code,
          displayName: row.site_display_name,
        }),
      }),
    })
  })

  if (endpoints.some((endpoint) => endpoint === null)) {
    return null
  }

  return Object.freeze({
    id: connectionId,
    kind: 'physical',
    createdAt: rows[0].created_at,
    description: typeof rows[0].description === 'string' ? rows[0].description : null,
    verificationStatus: rows[0].verification_status,
    endpoints: Object.freeze(endpoints.slice().sort((left, right) => left.role.localeCompare(right.role))),
  })
}

export function createTopologyService({
  readOnlyTransaction = withReadOnlyTransaction,
} = {}) {
  async function getTopology(options = {}) {
    const siteId = Object.hasOwn(options, 'siteId') ? options.siteId : null

    const rows = await readOnlyTransaction((transaction) =>
      createTopologyRepository(transaction).listTopology(siteId))

    const groupedEdges = new Map()
    for (const row of rows.edgeRows) {
      const connectionId = row.connection_id
      if (!groupedEdges.has(connectionId)) groupedEdges.set(connectionId, [])
      groupedEdges.get(connectionId).push(row)
    }

    const physicalEdges = []
    for (const [connectionId, edgeRows] of groupedEdges) {
      const edge = toSafeEdge(connectionId, edgeRows)
      if (!edge) continue
      if (siteId) {
        const matchesSite = edge.endpoints.some((endpoint) => endpoint.device.site.id === siteId)
        if (!matchesSite) continue
      }
      physicalEdges.push(edge)
    }

    const edgeDeviceIds = new Set()
    const edgeSiteIds = new Set()
    for (const edge of physicalEdges) {
      for (const endpoint of edge.endpoints) {
        edgeDeviceIds.add(endpoint.device.id)
        edgeSiteIds.add(endpoint.device.site.id)
      }
    }

    const safeSites = siteId
      ? rows.sites
        .map(toSafeSite)
        .filter((site) => site !== null)
        .filter((site) => site.id === siteId || edgeSiteIds.has(site.id))
      : rows.sites.map(toSafeSite).filter((site) => site !== null)

    const safeDevices = rows.devices
      .map(toSafeDevice)
      .filter((device) => device !== null)
      .filter((device) => !siteId || device.site?.id === siteId || edgeDeviceIds.has(device.id))

    const includedDeviceIds = new Set(safeDevices.map((device) => device.id))
    const safeInterfaces = rows.interfaces
      .map(toSafeInterface)
      .filter((interfaceRow) => interfaceRow !== null)
      .filter((interfaceRow) => !siteId || includedDeviceIds.has(interfaceRow.deviceId))

    const topology = Object.freeze({
      sites: Object.freeze(safeSites),
      devices: Object.freeze(safeDevices),
      interfaces: Object.freeze(safeInterfaces),
      physicalEdges: Object.freeze(physicalEdges),
      counts: Object.freeze({
        sites: safeSites.length,
        devices: safeDevices.length,
        interfaces: safeInterfaces.length,
        physicalEdges: physicalEdges.length,
      }),
    })

    return Object.freeze({ topology })
  }

  return Object.freeze({ getTopology })
}

export const topologyService = createTopologyService()
