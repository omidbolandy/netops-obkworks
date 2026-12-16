import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeviceService } from '../../src/services/deviceService.js'

const deviceId = '00000000-0000-4000-8000-000000000001'
const siteId = '00000000-0000-4000-8000-000000000002'
const deviceTypeId = '00000000-0000-4000-8000-000000000003'

function row(id = deviceId) {
  return {
    id,
    site_id: siteId,
    site_code: 'HEAD-OFFICE',
    site_display_name: 'Head Office',
    site_is_active: true,
    device_type_id: deviceTypeId,
    device_type_code: 'router',
    device_type_display_name: 'Router',
    device_type_is_active: true,
    name: 'edge-router-01',
    hostname: 'edge-01.example.test',
    manufacturer: 'Example Networks',
    model: 'XR-1',
    serial_number: 'SN-12345',
    status: 'active',
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-02T00:00:00Z'),
    internal_details: 'must not escape',
    credential: 'must not escape',
  }
}

test('lists safe Devices with Site and Device Type relationships through read-only transaction', async () => {
  let transactionCount = 0
  const service = createDeviceService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [row()] } } })
    },
  })

  const result = await service.listDevices()
  assert.equal(transactionCount, 1)
  assert.equal(result.length, 1)
  assert.deepEqual(result[0], {
    id: deviceId,
    site: {
      id: siteId,
      code: 'HEAD-OFFICE',
      displayName: 'Head Office',
      isActive: true,
    },
    deviceType: {
      id: deviceTypeId,
      code: 'router',
      displayName: 'Router',
      isActive: true,
    },
    name: 'edge-router-01',
    hostname: 'edge-01.example.test',
    manufacturer: 'Example Networks',
    model: 'XR-1',
    serialNumber: 'SN-12345',
    status: 'active',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
  })
  assert.equal(Object.hasOwn(result[0], 'internal_details'), false)
  assert.equal(Object.hasOwn(result[0], 'credential'), false)
})

test('returns a Device detail record with the correct related entities', async () => {
  const service = createDeviceService({
    readOnlyTransaction: (operation) => operation({
      async query() { return { rows: [row()] } },
    }),
  })

  const result = await service.getDevice(deviceId)
  assert.equal(result.id, deviceId)
  assert.deepEqual(result.site, {
    id: siteId,
    code: 'HEAD-OFFICE',
    displayName: 'Head Office',
    isActive: true,
  })
  assert.deepEqual(result.deviceType, {
    id: deviceTypeId,
    code: 'router',
    displayName: 'Router',
    isActive: true,
  })
})

test('rejects invalid IDs before database access and reports unknown valid IDs', async () => {
  let transactionCount = 0
  const service = createDeviceService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [] } } })
    },
  })

  await assert.rejects(service.getDevice('not-a-uuid'), {
    code: 'INVALID_DEVICE_ID',
    statusCode: 422,
  })
  assert.equal(transactionCount, 0)
  await assert.rejects(service.getDevice(deviceId), {
    code: 'DEVICE_NOT_FOUND',
    statusCode: 404,
  })
  assert.equal(transactionCount, 1)
})

test('forwards only sanitized database errors', async () => {
  const service = createDeviceService({
    readOnlyTransaction: (operation) => operation({
      async query() { throw new Error('private database details') },
    }),
  })

  await assert.rejects(service.getDevice(deviceId), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /private database details/)
    return true
  })
})
