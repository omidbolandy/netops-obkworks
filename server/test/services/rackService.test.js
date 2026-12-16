import assert from 'node:assert/strict'
import test from 'node:test'
import { createRackService } from '../../src/services/rackService.js'

const rackId = '00000000-0000-4000-8000-000000000001'
const siteId = '00000000-0000-4000-8000-000000000002'

function row(id = rackId) {
  return {
    id,
    site_id: siteId,
    site_code: 'HEAD-OFFICE',
    site_display_name: 'Head Office',
    site_is_active: true,
    code: 'RACK-01',
    name: 'Core Rack',
    capacity_units: 42,
    location: 'Server room',
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-02T00:00:00Z'),
    internal_details: 'must not escape',
    placements: [{ device_id: 'hidden' }],
  }
}

test('lists safe Rack values with Site summary through read-only transaction', async () => {
  let transactionCount = 0
  const service = createRackService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [row()] } } })
    },
  })

  const result = await service.listRacks()
  assert.equal(transactionCount, 1)
  assert.equal(result.length, 1)
  assert.deepEqual(result[0], {
    id: rackId,
    site: {
      id: siteId,
      code: 'HEAD-OFFICE',
      displayName: 'Head Office',
      isActive: true,
    },
    code: 'RACK-01',
    name: 'Core Rack',
    capacityUnits: 42,
    location: 'Server room',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
  })
  assert.equal(Object.hasOwn(result[0], 'internal_details'), false)
  assert.equal(Object.hasOwn(result[0], 'placements'), false)
  assert.equal(Object.hasOwn(result[0], 'status'), false)
})

test('returns Rack detail with its actual owning Site summary', async () => {
  const service = createRackService({
    readOnlyTransaction: (operation) => operation({
      async query() { return { rows: [row()] } },
    }),
  })

  const result = await service.getRack(rackId)
  assert.equal(result.id, rackId)
  assert.deepEqual(result.site, {
    id: siteId,
    code: 'HEAD-OFFICE',
    displayName: 'Head Office',
    isActive: true,
  })
})

test('rejects invalid IDs before database access and reports unknown valid IDs', async () => {
  let transactionCount = 0
  const service = createRackService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [] } } })
    },
  })

  await assert.rejects(service.getRack('not-a-uuid'), {
    code: 'INVALID_RACK_ID',
    statusCode: 422,
  })
  assert.equal(transactionCount, 0)
  await assert.rejects(service.getRack(rackId), {
    code: 'RACK_NOT_FOUND',
    statusCode: 404,
  })
  assert.equal(transactionCount, 1)
})

test('forwards only sanitized database errors', async () => {
  const service = createRackService({
    readOnlyTransaction: (operation) => operation({
      async query() { throw new Error('private database details') },
    }),
  })

  await assert.rejects(service.getRack(rackId), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /private database details/)
    return true
  })
})
