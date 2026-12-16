import assert from 'node:assert/strict'
import test from 'node:test'
import { createInterfaceVlanMembershipService } from '../../src/services/interfaceVlanMembershipService.js'

const membershipId = '00000000-0000-4000-8000-000000000001'
const siteId = '00000000-0000-4000-8000-000000000002'
const interfaceId = '00000000-0000-4000-8000-000000000003'
const deviceId = '00000000-0000-4000-8000-000000000004'
const vlanId = '00000000-0000-4000-8000-000000000005'
const createdAt = new Date('2026-01-01T00:00:00Z')

function row(overrides = {}) {
  return {
    id: membershipId,
    site_id: siteId,
    site_code: 'HEAD-OFFICE',
    site_display_name: 'Head Office',
    site_is_active: true,
    interface_id: interfaceId,
    interface_name: 'Ethernet-1',
    interface_vlan_mode: 'trunk',
    device_id: deviceId,
    device_name: 'edge-switch',
    device_hostname: 'edge-01',
    device_status: 'active',
    vlan_id: vlanId,
    vlan_number: 120,
    vlan_name: 'Engineering',
    vlan_description: 'Engineering network',
    membership_mode: 'tagged',
    created_at: createdAt.toISOString(),
    internal_details: 'must not escape',
    ...overrides,
  }
}

test('returns safe Membership with actual mode and Site-owned Interface, Device, and VLAN summaries', async () => {
  let transactionCount = 0
  const service = createInterfaceVlanMembershipService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [row()] } } })
    },
  })

  const result = await service.listInterfaceVlanMemberships()
  assert.equal(transactionCount, 1)
  assert.equal(result.length, 1)
  assert.deepEqual(result[0], {
    id: membershipId,
    site: {
      id: siteId,
      code: 'HEAD-OFFICE',
      displayName: 'Head Office',
      isActive: true,
    },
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
    vlan: {
      id: vlanId,
      vlanNumber: 120,
      name: 'Engineering',
      description: 'Engineering network',
    },
    membershipMode: 'tagged',
    createdAt,
  })
  assert.equal(Object.hasOwn(result[0], 'status'), false)
  assert.equal(Object.hasOwn(result[0], 'internal_details'), false)
})

test('preserves actual Access, Tagged, and Native modes without deriving configuration state', async () => {
  const service = createInterfaceVlanMembershipService({
    readOnlyTransaction: (operation) => operation({
      async query() {
        return {
          rows: [
            row({ membership_mode: 'access', interface_vlan_mode: 'access' }),
            row({
              id: '00000000-0000-4000-8000-000000000006',
              membership_mode: 'tagged',
            }),
            row({
              id: '00000000-0000-4000-8000-000000000007',
              membership_mode: 'native',
            }),
          ],
        }
      },
    }),
  })

  const result = await service.listInterfaceVlanMemberships()
  assert.deepEqual(result.map(({ membershipMode }) => membershipMode), [
    'access',
    'tagged',
    'native',
  ])
})

test('rejects invalid IDs before database access and reports unknown valid IDs', async () => {
  let transactionCount = 0
  const service = createInterfaceVlanMembershipService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [] } } })
    },
  })

  await assert.rejects(service.getInterfaceVlanMembership('not-a-uuid'), {
    code: 'INVALID_INTERFACE_VLAN_MEMBERSHIP_ID',
    statusCode: 422,
  })
  assert.equal(transactionCount, 0)
  await assert.rejects(service.getInterfaceVlanMembership(membershipId), {
    code: 'INTERFACE_VLAN_MEMBERSHIP_NOT_FOUND',
    statusCode: 404,
  })
  assert.equal(transactionCount, 1)
})

test('rejects missing or inconsistent Site, Interface, Device, VLAN, and mode data', async () => {
  const invalidRows = [
    row({ site_id: null, site_code: null, site_display_name: null }),
    row({ interface_id: null, interface_name: null }),
    row({ device_id: null, device_name: null }),
    row({ vlan_id: null, vlan_name: null }),
    row({ vlan_number: 0 }),
    row({ vlan_number: 4095 }),
    row({ membership_mode: 'unknown' }),
    row({ interface_vlan_mode: 'invalid' }),
    row({ created_at: 'not-a-timestamp' }),
  ]

  for (const invalidRow of invalidRows) {
    const service = createInterfaceVlanMembershipService({
      readOnlyTransaction: (operation) => operation({
        async query() { return { rows: [invalidRow] } },
      }),
    })
    await assert.rejects(service.listInterfaceVlanMemberships(), {
      code: 'INTERFACE_VLAN_MEMBERSHIP_INTEGRITY_ERROR',
      statusCode: 500,
    })
  }
})

test('forwards only sanitized database errors', async () => {
  const service = createInterfaceVlanMembershipService({
    readOnlyTransaction: (operation) => operation({
      async query() { throw new Error('private database details') },
    }),
  })

  await assert.rejects(service.getInterfaceVlanMembership(membershipId), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /private database details/)
    return true
  })
})
