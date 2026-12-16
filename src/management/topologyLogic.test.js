import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildTopologyLayout,
  createTopologyDetailLoader,
  validateTopologyPayload,
} from './topologyLogic.js'

const ahvazSite = { id: 'ahvaz', code: 'AHV', displayName: 'Ahvaz Branch' }
const mainSite = { id: 'main', code: 'MNO', displayName: 'Main Office' }

test('validates topology payload shape', () => {
  assert.equal(validateTopologyPayload({
    sites: [], devices: [], interfaces: [], physicalEdges: [],
  }), true)
  assert.equal(validateTopologyPayload({}), false)
  assert.equal(validateTopologyPayload(null), false)
})

test('lays out Ahvaz left and Main Office right without inferred edges', () => {
  const layout = buildTopologyLayout({
    sites: [mainSite, ahvazSite],
    devices: [
      { id: 'router-ahv', name: 'R1', site: ahvazSite, deviceType: { code: 'router', displayName: 'Router' }, status: 'active' },
      { id: 'switch-main', name: 'SW1', site: mainSite, deviceType: { code: 'switch', displayName: 'Switch' }, status: 'active' },
    ],
    interfaces: [
      { id: 'i-ahv', name: 'Gi0/0', deviceId: 'router-ahv', siteId: 'ahvaz' },
      { id: 'i-main', name: 'Gi0/1', deviceId: 'switch-main', siteId: 'main' },
    ],
    physicalEdges: [],
  })

  assert.equal(layout.nodes.find((node) => node.id === 'router-ahv').position.x, 0)
  assert.equal(layout.nodes.find((node) => node.id === 'switch-main').position.x, 420)
  assert.equal(layout.edges.length, 0)
})

test('creates exactly one undirected physical edge and retains both endpoints', () => {
  const layout = buildTopologyLayout({
    sites: [ahvazSite, mainSite],
    devices: [
      { id: 'router-ahv', name: 'R1', site: ahvazSite, deviceType: { code: 'router' } },
      { id: 'router-main', name: 'R2', site: mainSite, deviceType: { code: 'router' } },
    ],
    interfaces: [
      { id: 'i-ahv', name: 'Gi0/0', deviceId: 'router-ahv', siteId: 'ahvaz' },
      { id: 'i-main', name: 'Gi0/1', deviceId: 'router-main', siteId: 'main' },
    ],
    physicalEdges: [{
      id: 'connection-1',
      kind: 'physical',
      verificationStatus: 'verified',
      endpoints: [
        { role: 'A', interface: { id: 'i-ahv', name: 'Gi0/0' }, device: { id: 'router-ahv', name: 'R1', site: ahvazSite } },
        { role: 'B', interface: { id: 'i-main', name: 'Gi0/1' }, device: { id: 'router-main', name: 'R2', site: mainSite } },
      ],
    }],
  })

  assert.equal(layout.edges.length, 1)
  assert.equal(layout.edges[0].source, 'router-ahv')
  assert.equal(layout.edges[0].target, 'router-main')
  assert.equal(layout.edges[0].animated, false)
  assert.equal(layout.edges[0].style.strokeDasharray, undefined)
  assert.equal(layout.edges[0].data.verificationStatus, 'verified')
  assert.equal(layout.edges[0].data.endpoints.length, 2)
  assert.equal(layout.nodes.length, 2)
})

test('renders unverified physical edges with dashed styling', () => {
  const layout = buildTopologyLayout({
    sites: [mainSite],
    devices: [
      { id: 'switch-main', name: 'SW2', site: mainSite, deviceType: { code: 'switch' } },
      { id: 'server-main', name: 'SRV1', site: mainSite, deviceType: { code: 'server' } },
    ],
    interfaces: [
      { id: 'i-switch', name: 'Gi1/0/3', deviceId: 'switch-main', siteId: 'main' },
      { id: 'i-server', name: 'NIC1', deviceId: 'server-main', siteId: 'main' },
    ],
    physicalEdges: [{
      id: 'connection-unverified',
      kind: 'physical',
      verificationStatus: 'unverified',
      endpoints: [
        { role: 'A', interface: { id: 'i-switch', name: 'Gi1/0/3' }, device: { id: 'switch-main', name: 'SW2', site: mainSite } },
        { role: 'B', interface: { id: 'i-server', name: 'NIC1' }, device: { id: 'server-main', name: 'SRV1', site: mainSite } },
      ],
    }],
  })

  assert.equal(layout.edges.length, 1)
  assert.equal(layout.edges[0].style.strokeDasharray, '8 6')
  assert.equal(layout.edges[0].data.verificationStatus, 'unverified')
})

test('drops physical edges with missing, null, or unsupported verification status', () => {
  const layout = buildTopologyLayout({
    sites: [mainSite],
    devices: [
      { id: 'switch-main', name: 'SW2', site: mainSite, deviceType: { code: 'switch' } },
      { id: 'server-main', name: 'SRV1', site: mainSite, deviceType: { code: 'server' } },
    ],
    interfaces: [
      { id: 'i-switch', name: 'Gi1/0/3', deviceId: 'switch-main', siteId: 'main' },
      { id: 'i-server', name: 'NIC1', deviceId: 'server-main', siteId: 'main' },
    ],
    physicalEdges: [
      {
        id: 'missing-status', kind: 'physical',
        endpoints: [
          { role: 'A', interface: { id: 'i-switch', name: 'Gi1/0/3' }, device: { id: 'switch-main', name: 'SW2', site: mainSite } },
          { role: 'B', interface: { id: 'i-server', name: 'NIC1' }, device: { id: 'server-main', name: 'SRV1', site: mainSite } },
        ],
      },
      {
        id: 'null-status', kind: 'physical', verificationStatus: null,
        endpoints: [
          { role: 'A', interface: { id: 'i-switch', name: 'Gi1/0/3' }, device: { id: 'switch-main', name: 'SW2', site: mainSite } },
          { role: 'B', interface: { id: 'i-server', name: 'NIC1' }, device: { id: 'server-main', name: 'SRV1', site: mainSite } },
        ],
      },
      {
        id: 'unsupported-status', kind: 'physical', verificationStatus: 'confirmed',
        endpoints: [
          { role: 'A', interface: { id: 'i-switch', name: 'Gi1/0/3' }, device: { id: 'switch-main', name: 'SW2', site: mainSite } },
          { role: 'B', interface: { id: 'i-server', name: 'NIC1' }, device: { id: 'server-main', name: 'SRV1', site: mainSite } },
        ],
      },
    ],
  })

  assert.equal(layout.edges.length, 0)
})

test('drops malformed physical edges instead of inferring links', () => {
  const layout = buildTopologyLayout({
    sites: [ahvazSite],
    devices: [{ id: 'router-ahv', name: 'R1', site: ahvazSite, deviceType: { code: 'router' } }],
    interfaces: [{ id: 'i-ahv', name: 'Gi0/0', deviceId: 'router-ahv', siteId: 'ahvaz' }],
    physicalEdges: [
      { id: 'missing-b', endpoints: [{ role: 'A', interface: { id: 'i-ahv' }, device: { id: 'router-ahv', site: ahvazSite } }] },
      { id: 'same-device', endpoints: [
        { role: 'A', interface: { id: 'i-ahv' }, device: { id: 'router-ahv', site: ahvazSite } },
        { role: 'B', interface: { id: 'i-ahv' }, device: { id: 'router-ahv', site: ahvazSite } },
      ] },
    ],
  })

  assert.equal(layout.edges.length, 0)
})

function createDetailApi(overrides = {}) {
  const calls = []
  const defaults = {
    '/devices/device-1': { device: { id: 'device-1', hostname: 'edge.example.test' } },
    '/interfaces/lookup': {
      interfaces: [{ id: 'interface-1', device: { id: 'device-1' } }],
    },
    '/interface-ip-assignments/lookup': {
      interfaceIpAssignments: [{ id: 'assignment-1', interface: { device: { id: 'device-1' } } }],
    },
    '/interface-vlan-memberships/lookup': {
      interfaceVlanMemberships: [{ id: 'membership-1', interface: { device: { id: 'device-1' } } }],
    },
    '/rack-placements/lookup': {
      rackPlacements: [{ id: 'placement-1', device: { id: 'device-1' } }],
    },
  }
  return {
    calls,
    api: {
      get(path) {
        calls.push(path)
        if (overrides[path]) return overrides[path]()
        return Promise.resolve(defaults[path])
      },
    },
  }
}

test('loads all device detail requests successfully and retains successful empty collections', async () => {
  const { api, calls } = createDetailApi({
    '/interfaces/lookup': () => Promise.resolve({ interfaces: [] }),
  })
  let state
  const loader = createTopologyDetailLoader(api, (next) => { state = next })

  await loader.load('device-1')

  assert.equal(calls.length, 5)
  assert.deepEqual(state.errors, {})
  assert.deepEqual(state.details.interfaces, [])
  assert.equal(state.details.device.hostname, 'edge.example.test')
  assert.equal(state.details.assignments.length, 1)
  assert.deepEqual(state.pending, {})
})

test('preserves successful results and exposes one failed detail request', async () => {
  const { api } = createDetailApi({
    '/interfaces/lookup': () => Promise.reject(new Error('private service detail')),
  })
  let state
  const loader = createTopologyDetailLoader(api, (next) => { state = next })

  await loader.load('device-1')

  assert.deepEqual(state.errors, { interfaces: true })
  assert.equal(state.details.device.id, 'device-1')
  assert.equal(state.details.assignments.length, 1)
  assert.equal(Object.hasOwn(state.details, 'interfaces'), false)
})

test('reports multiple independent detail failures without discarding successful data', async () => {
  const { api } = createDetailApi({
    '/devices/device-1': () => Promise.reject(new Error('device unavailable')),
    '/rack-placements/lookup': () => Promise.reject(new Error('placement unavailable')),
  })
  let state
  const loader = createTopologyDetailLoader(api, (next) => { state = next })

  await loader.load('device-1')

  assert.deepEqual(state.errors, { device: true, placements: true })
  assert.equal(state.details.interfaces.length, 1)
  assert.equal(state.details.memberships.length, 1)
})

test('retries only failed detail requests and clears only the recovered error', async () => {
  let interfaceAttempts = 0
  const { api, calls } = createDetailApi({
    '/interfaces/lookup': () => {
      interfaceAttempts += 1
      return interfaceAttempts === 1
        ? Promise.reject(new Error('temporary failure'))
        : Promise.resolve({ interfaces: [] })
    },
    '/rack-placements/lookup': () => Promise.reject(new Error('still unavailable')),
  })
  let state
  const loader = createTopologyDetailLoader(api, (next) => { state = next })

  await loader.load('device-1')
  await loader.load('device-1', { failedOnly: true })

  assert.equal(calls.filter((path) => path === '/interfaces/lookup').length, 2)
  assert.equal(calls.filter((path) => path === '/devices/device-1').length, 1)
  assert.deepEqual(state.errors, { placements: true })
  assert.deepEqual(state.details.interfaces, [])
  assert.equal(state.details.device.id, 'device-1')
})

test('failed retries remain visible and retry loading does not duplicate requests', async () => {
  let rejectInterface
  let interfaceAttempts = 0
  const { api, calls } = createDetailApi({
    '/interfaces/lookup': () => {
      interfaceAttempts += 1
      if (interfaceAttempts === 1) return Promise.reject(new Error('initial failure'))
      return new Promise((resolve, reject) => { rejectInterface = reject })
    },
  })
  const states = []
  const loader = createTopologyDetailLoader(api, (next) => states.push(next))

  await loader.load('device-1')
  const retry = loader.load('device-1', { failedOnly: true })
  const duplicateRetry = loader.load('device-1', { failedOnly: true })
  await Promise.resolve()

  assert.equal(calls.filter((path) => path === '/interfaces/lookup').length, 2)
  assert.equal(states.at(-1).pending.interfaces, true)
  rejectInterface(new Error('retry failed'))
  await Promise.all([retry, duplicateRetry])

  assert.deepEqual(states.at(-1).errors, { interfaces: true })
  assert.deepEqual(states.at(-1).pending, {})
})
