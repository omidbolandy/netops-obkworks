import assert from 'node:assert/strict'
import test from 'node:test'
import { createTopologyService } from '../../src/services/topologyService.js'

const ahvazSiteId = '00000000-0000-4000-8000-000000000001'
const mainSiteId = '00000000-0000-4000-8000-000000000002'
const ahvazRouterId = '00000000-0000-4000-8000-000000000011'
const mainRouterId = '00000000-0000-4000-8000-000000000012'
const ahvazInterfaceId = '00000000-0000-4000-8000-000000000021'
const mainInterfaceId = '00000000-0000-4000-8000-000000000022'
const connectionId = '00000000-0000-4000-8000-000000000031'

function fixture() {
  return {
    sites: [
      { id: ahvazSiteId, code: 'AHV', display_name: 'Ahvaz Branch', is_active: true },
      { id: mainSiteId, code: 'MNO', display_name: 'Main Office', is_active: true },
    ],
    devices: [
      {
        id: ahvazRouterId,
        site_id: ahvazSiteId,
        site_code: 'AHV',
        site_display_name: 'Ahvaz Branch',
        site_is_active: true,
        device_type_id: '00000000-0000-4000-8000-000000000041',
        device_type_code: 'router',
        device_type_display_name: 'Router',
        name: 'R1',
        status: 'active',
        serial_number: 'INTERNAL-ASSET-1',
      },
      {
        id: mainRouterId,
        site_id: mainSiteId,
        site_code: 'MNO',
        site_display_name: 'Main Office',
        site_is_active: true,
        device_type_id: '00000000-0000-4000-8000-000000000042',
        device_type_code: 'router',
        device_type_display_name: 'Router',
        name: 'R2',
        status: 'active',
        serial_number: null,
      },
    ],
    interfaces: [
      { id: ahvazInterfaceId, site_id: ahvazSiteId, device_id: ahvazRouterId, name: 'Gi0/0', mac_address: null, description: null },
      { id: mainInterfaceId, site_id: mainSiteId, device_id: mainRouterId, name: 'Gi0/1', mac_address: null, description: null },
    ],
    edgeRows: [
      {
        connection_id: connectionId,
        created_at: new Date('2026-12-09T10:00:00Z'),
        description: null,
        verification_status: 'unverified',
        endpoint_role: 'A',
        interface_id: ahvazInterfaceId,
        interface_name: 'Gi0/0',
        device_id: ahvazRouterId,
        device_name: 'R1',
        device_status: 'active',
        site_id: ahvazSiteId,
        site_code: 'AHV',
        site_display_name: 'Ahvaz Branch',
      },
      {
        connection_id: connectionId,
        created_at: new Date('2026-12-09T10:00:00Z'),
        description: null,
        verification_status: 'unverified',
        endpoint_role: 'B',
        interface_id: mainInterfaceId,
        interface_name: 'Gi0/1',
        device_id: mainRouterId,
        device_name: 'R2',
        device_status: 'active',
        site_id: mainSiteId,
        site_code: 'MNO',
        site_display_name: 'Main Office',
      },
    ],
  }
}

test('all-sites and selected-site topology behavior retains exactly one cross-site edge', async () => {
  const repositoryRows = fixture()
  const allResult = await createTopologyService({
    readOnlyTransaction: (operation) => operation({
      async query(text) {
        if (text.includes('FROM sites AS site')) return { rows: repositoryRows.sites }
        if (text.includes('FROM devices AS device')) return { rows: repositoryRows.devices }
        if (text.includes('FROM interfaces AS network_interface')) return { rows: repositoryRows.interfaces }
        if (text.includes('FROM connections AS connection')) return { rows: repositoryRows.edgeRows }
        return { rows: [] }
      },
    }),
  }).getTopology()

  assert.equal(allResult.topology.physicalEdges.length, 1)
  assert.equal(allResult.topology.physicalEdges[0].verificationStatus, 'unverified')
  assert.deepEqual(allResult.topology.physicalEdges[0].endpoints.map((endpoint) => endpoint.role), ['A', 'B'])
  assert.equal(allResult.topology.counts.physicalEdges, 1)

  const ahvazResult = await createTopologyService({
    readOnlyTransaction: (operation) => operation({
      async query(text) {
        if (text.includes('FROM sites AS site')) return { rows: repositoryRows.sites }
        if (text.includes('FROM devices AS device')) return { rows: repositoryRows.devices }
        if (text.includes('FROM interfaces AS network_interface')) return { rows: repositoryRows.interfaces }
        if (text.includes('FROM connections AS connection')) return { rows: repositoryRows.edgeRows }
        return { rows: [] }
      },
    }),
  }).getTopology({ siteId: ahvazSiteId })

  assert.equal(ahvazResult.topology.physicalEdges.length, 1)
  assert.equal(ahvazResult.topology.devices.length, 2)
  assert.deepEqual(ahvazResult.topology.devices.map((device) => device.id).sort(), [ahvazRouterId, mainRouterId].sort())
  assert.equal(ahvazResult.topology.sites.length, 2)
})

test('rejects missing, duplicate-role, and identical-interface endpoint sets', async () => {
  const base = fixture()
  const cases = [
    base.edgeRows.slice(0, 1),
    [base.edgeRows[0], { ...base.edgeRows[0], interface_id: mainInterfaceId }],
    [base.edgeRows[0], { ...base.edgeRows[1], interface_id: ahvazInterfaceId }],
  ]

  for (const edgeRows of cases) {
    const rows = { ...base, edgeRows }
    const result = await createTopologyService({
      readOnlyTransaction: (operation) => operation({
        async query(text) {
          if (text.includes('FROM sites AS site')) return { rows: rows.sites }
          if (text.includes('FROM devices AS device')) return { rows: rows.devices }
          if (text.includes('FROM interfaces AS network_interface')) return { rows: rows.interfaces }
          if (text.includes('FROM connections AS connection')) return { rows: rows.edgeRows }
          return { rows: [] }
        },
      }),
    }).getTopology()

    assert.equal(result.topology.physicalEdges.length, 0)
  }
})

test('missing optional fields remain safe and sensitive fields are not returned', async () => {
  const base = fixture()
  base.devices[0] = { ...base.devices[0], serial_number: 'INTERNAL-ASSET-1', credential: 'secret' }
  base.devices[1] = { ...base.devices[1], serial_number: null, credential: 'secret' }

  const result = await createTopologyService({
    readOnlyTransaction: (operation) => operation({
      async query(text) {
        if (text.includes('FROM sites AS site')) return { rows: base.sites }
        if (text.includes('FROM devices AS device')) return { rows: base.devices }
        if (text.includes('FROM interfaces AS network_interface')) return { rows: base.interfaces }
        if (text.includes('FROM connections AS connection')) return { rows: base.edgeRows }
        return { rows: [] }
      },
    }),
  }).getTopology()

  const json = JSON.stringify(result)
  assert.doesNotMatch(json, /INTERNAL-ASSET-1|credential|secret|password|token|apiKey|databaseUrl/i)
})
