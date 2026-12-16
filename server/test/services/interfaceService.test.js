import assert from 'node:assert/strict'
import test from 'node:test'
import { createInterfaceService } from '../../src/services/interfaceService.js'

const interfaceId = '00000000-0000-4000-8000-000000000001'
const siteId = '00000000-0000-4000-8000-000000000002'
const deviceId = '00000000-0000-4000-8000-000000000003'

function row(id = interfaceId) {
  return {
    id,
    site_id: siteId,
    site_code: 'HEAD-OFFICE',
    site_display_name: 'Head Office',
    device_id: deviceId,
    device_name: 'edge-router-01',
    device_hostname: 'edge-01.example.test',
    device_status: 'active',
    name: 'GigabitEthernet0/1',
    administrative_status: 'enabled',
    vlan_mode: 'trunk',
    mac_address: '00:11:22:33:44:55',
    description: 'Uplink',
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-02T00:00:00Z'),
    operational_status: 'up',
    secret: 'must not escape',
  }
}

test('lists safe Interface records with Device and Site summaries in read-only transaction', async () => {
  let transactionCount = 0
  const service = createInterfaceService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [row()] } } })
    },
  })

  const result = await service.listInterfaces()
  assert.equal(transactionCount, 1)
  assert.equal(result.length, 1)
  assert.deepEqual(result[0], {
    id: interfaceId,
    siteId,
    device: {
      id: deviceId,
      name: 'edge-router-01',
      hostname: 'edge-01.example.test',
      status: 'active',
      site: {
        id: siteId,
        code: 'HEAD-OFFICE',
        displayName: 'Head Office',
      },
    },
    name: 'GigabitEthernet0/1',
    administrativeStatus: 'enabled',
    vlanMode: 'trunk',
    macAddress: '00:11:22:33:44:55',
    description: 'Uplink',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
  })
  assert.equal(Object.hasOwn(result[0], 'operationalStatus'), false)
  assert.equal(Object.hasOwn(result[0], 'secret'), false)
})

test('returns Interface detail and the Site/Device relationship summaries', async () => {
  const service = createInterfaceService({
    readOnlyTransaction: (operation) => operation({
      async query() { return { rows: [row()] } },
    }),
  })

  const result = await service.getInterface(interfaceId)
  assert.equal(result.id, interfaceId)
  assert.equal(result.device.id, deviceId)
  assert.deepEqual(result.device.site, {
    id: siteId,
    code: 'HEAD-OFFICE',
    displayName: 'Head Office',
  })
})

test('rejects invalid IDs before database access and reports unknown valid IDs', async () => {
  let transactionCount = 0
  const service = createInterfaceService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [] } } })
    },
  })

  await assert.rejects(service.getInterface('not-a-uuid'), {
    code: 'INVALID_INTERFACE_ID',
    statusCode: 422,
  })
  assert.equal(transactionCount, 0)
  await assert.rejects(service.getInterface(interfaceId), {
    code: 'INTERFACE_NOT_FOUND',
    statusCode: 404,
  })
  assert.equal(transactionCount, 1)
})

test('forwards only sanitized database errors', async () => {
  const service = createInterfaceService({
    readOnlyTransaction: (operation) => operation({
      async query() { throw new Error('private database details') },
    }),
  })

  await assert.rejects(service.getInterface(interfaceId), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /private database details/)
    return true
  })
})
