import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeviceTypeService } from '../../src/services/deviceTypeService.js'

const deviceTypeId = '00000000-0000-4000-8000-000000000001'

function row(id = deviceTypeId) {
  return {
    id,
    code: 'router',
    display_name: 'Router',
    is_active: true,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-02T00:00:00Z'),
    internal_details: 'must not escape',
  }
}

test('lists safe Device Type values through one read-only transaction', async () => {
  let transactionCount = 0
  const transaction = {
    async query() { return { rows: [row()] } },
  }
  const service = createDeviceTypeService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation(transaction)
    },
  })

  const result = await service.listDeviceTypes()
  assert.equal(transactionCount, 1)
  assert.equal(result.length, 1)
  assert.deepEqual(Object.keys(result[0]), [
    'id',
    'code',
    'displayName',
    'isActive',
    'createdAt',
    'updatedAt',
  ])
  assert.equal(result[0].code, 'router')
  assert.equal(Object.hasOwn(result[0], 'internal_details'), false)
})

test('returns a safe Device Type detail record', async () => {
  const service = createDeviceTypeService({
    readOnlyTransaction: (operation) => operation({
      async query() { return { rows: [row()] } },
    }),
  })

  const result = await service.getDeviceType(deviceTypeId)
  assert.deepEqual(result, {
    id: deviceTypeId,
    code: 'router',
    displayName: 'Router',
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
  })
})

test('rejects invalid IDs before database access and reports unknown valid IDs', async () => {
  let transactionCount = 0
  const service = createDeviceTypeService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [] } } })
    },
  })

  await assert.rejects(service.getDeviceType('not-a-uuid'), {
    code: 'INVALID_DEVICE_TYPE_ID',
    statusCode: 422,
  })
  assert.equal(transactionCount, 0)
  await assert.rejects(service.getDeviceType(deviceTypeId), {
    code: 'DEVICE_TYPE_NOT_FOUND',
    statusCode: 404,
  })
  assert.equal(transactionCount, 1)
})

test('forwards only sanitized database errors', async () => {
  const service = createDeviceTypeService({
    readOnlyTransaction: (operation) => operation({
      async query() { throw new Error('private database details') },
    }),
  })

  await assert.rejects(service.getDeviceType(deviceTypeId), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /private database details/)
    return true
  })
})
