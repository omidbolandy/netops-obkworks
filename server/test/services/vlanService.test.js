import assert from 'node:assert/strict'
import test from 'node:test'
import { createVlanService } from '../../src/services/vlanService.js'

const vlanId = '00000000-0000-4000-8000-000000000001'
const siteId = '00000000-0000-4000-8000-000000000002'
const membershipId = '00000000-0000-4000-8000-000000000003'
const interfaceId = '00000000-0000-4000-8000-000000000004'
const deviceId = '00000000-0000-4000-8000-000000000005'
const createdAt = new Date('2026-01-01T00:00:00Z')

function membership(overrides = {}) {
  return {
    id: membershipId,
    membershipMode: 'tagged',
    createdAt: createdAt.toISOString(),
    interface: {
      id: interfaceId,
      name: 'Ethernet-1',
      vlanMode: 'trunk',
      device: {
        id: deviceId,
        name: 'edge-switch',
        hostname: 'edge-01',
        status: 'active',
      },
    },
    ...overrides,
  }
}

function row(overrides = {}) {
  return {
    id: vlanId,
    site_id: siteId,
    site_code: 'HEAD-OFFICE',
    site_display_name: 'Head Office',
    site_is_active: true,
    vlan_number: 120,
    name: 'Engineering',
    description: 'Engineering network',
    created_at: createdAt,
    updated_at: createdAt,
    memberships: [membership()],
    internal_details: 'must not escape',
    ...overrides,
  }
}

test('returns VLAN details, safe Site and membership summaries, and stored tagging mode', async () => {
  let transactionCount = 0
  const service = createVlanService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [row()] } } })
    },
  })

  const result = await service.listVlans()
  assert.equal(transactionCount, 1)
  assert.equal(result.length, 1)
  assert.deepEqual(result[0], {
    id: vlanId,
    site: {
      id: siteId,
      code: 'HEAD-OFFICE',
      displayName: 'Head Office',
      isActive: true,
    },
    vlanNumber: 120,
    name: 'Engineering',
    description: 'Engineering network',
    createdAt,
    updatedAt: createdAt,
    memberships: [{
      id: membershipId,
      membershipMode: 'tagged',
      createdAt,
      interface: {
        id: interfaceId,
        name: 'Ethernet-1',
        vlanMode: 'trunk',
        device: {
          id: deviceId,
          name: 'edge-switch',
          hostname: 'edge-01',
          status: 'active',
        },
      },
    }],
  })
  assert.equal(result[0].memberships[0].membershipMode, 'tagged')
  assert.equal(Object.hasOwn(result[0], 'status'), false)
  assert.equal(Object.hasOwn(result[0], 'internal_details'), false)
})

test('supports unassigned VLANs and Access/Native membership modes without deriving lifecycle', async () => {
  const service = createVlanService({
    readOnlyTransaction: (operation) => operation({
      async query() {
        return {
          rows: [
            row({ memberships: [] }),
            row({
              id: '00000000-0000-4000-8000-000000000006',
              vlan_number: 1,
              memberships: [
                membership({
                  id: '00000000-0000-4000-8000-000000000007',
                  membershipMode: 'access',
                  interface: { ...membership().interface, vlanMode: 'access' },
                }),
                membership({
                  id: '00000000-0000-4000-8000-000000000008',
                  membershipMode: 'native',
                }),
              ],
            }),
          ],
        }
      },
    }),
  })

  const result = await service.listVlans()
  assert.deepEqual(result[0].memberships, [])
  assert.deepEqual(
    result[1].memberships.map(({ membershipMode }) => membershipMode),
    ['access', 'native'],
  )
  assert.equal(Object.hasOwn(result[0], 'isActive'), false)
})

test('rejects invalid IDs before database access and reports unknown valid IDs', async () => {
  let transactionCount = 0
  const service = createVlanService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [] } } })
    },
  })

  await assert.rejects(service.getVlan('not-a-uuid'), {
    code: 'INVALID_VLAN_ID',
    statusCode: 422,
  })
  assert.equal(transactionCount, 0)
  await assert.rejects(service.getVlan(vlanId), {
    code: 'VLAN_NOT_FOUND',
    statusCode: 404,
  })
  assert.equal(transactionCount, 1)
})

test('rejects out-of-range VLAN numbers and missing or inconsistent relationships', async () => {
  const invalidRows = [
    row({ vlan_number: 0 }),
    row({ vlan_number: 4095 }),
    row({ site_id: null, site_code: null, site_display_name: null }),
    row({ memberships: [membership({ interface: null })] }),
    row({
      memberships: [membership({
        interface: { ...membership().interface, device: null },
      })],
    }),
    row({ memberships: [membership({ membershipMode: 'unknown' })] }),
    row({
      memberships: [membership({
        interface: { ...membership().interface, vlanMode: 'invalid' },
      })],
    }),
  ]

  for (const invalidRow of invalidRows) {
    const service = createVlanService({
      readOnlyTransaction: (operation) => operation({
        async query() { return { rows: [invalidRow] } },
      }),
    })
    await assert.rejects(service.listVlans(), {
      code: 'VLAN_INTEGRITY_ERROR',
      statusCode: 500,
    })
  }
})

test('forwards only sanitized database errors', async () => {
  const service = createVlanService({
    readOnlyTransaction: (operation) => operation({
      async query() { throw new Error('private database details') },
    }),
  })

  await assert.rejects(service.getVlan(vlanId), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /private database details/)
    return true
  })
})
