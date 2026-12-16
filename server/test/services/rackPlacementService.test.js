import assert from 'node:assert/strict'
import test from 'node:test'
import { createRackPlacementService } from '../../src/services/rackPlacementService.js'

const rackPlacementId = '00000000-0000-4000-8000-000000000001'
const siteId = '00000000-0000-4000-8000-000000000002'
const rackId = '00000000-0000-4000-8000-000000000003'
const deviceId = '00000000-0000-4000-8000-000000000004'

function row(id = rackPlacementId) {
  return {
    id,
    site_id: siteId,
    site_code: 'HEAD-OFFICE',
    site_display_name: 'Head Office',
    site_is_active: true,
    rack_id: rackId,
    rack_code: 'RACK-01',
    rack_name: 'Core Rack',
    rack_capacity_units: 42,
    device_id: deviceId,
    device_name: 'edge-switch',
    device_hostname: 'edge-01.example.test',
    device_status: 'active',
    start_unit: 10,
    end_unit: 12,
    occupied_from: new Date('2026-01-01T00:00:00Z'),
    occupied_to: null,
    created_at: new Date('2026-01-01T00:00:00Z'),
    internal_details: 'must not escape',
    placement_status: 'must not be inferred',
  }
}

test('lists safe Rack Placements with Rack, Device, and Site summaries', async () => {
  let transactionCount = 0
  const service = createRackPlacementService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [row()] } } })
    },
  })

  const result = await service.listRackPlacements()
  assert.equal(transactionCount, 1)
  assert.equal(result.length, 1)
  assert.deepEqual(result[0], {
    id: rackPlacementId,
    site: {
      id: siteId,
      code: 'HEAD-OFFICE',
      displayName: 'Head Office',
      isActive: true,
    },
    rack: {
      id: rackId,
      code: 'RACK-01',
      name: 'Core Rack',
      capacityUnits: 42,
    },
    device: {
      id: deviceId,
      name: 'edge-switch',
      hostname: 'edge-01.example.test',
      status: 'active',
    },
    startUnit: 10,
    endUnit: 12,
    occupiedFrom: new Date('2026-01-01T00:00:00Z'),
    occupiedTo: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
  })
  assert.equal(Object.hasOwn(result[0], 'internal_details'), false)
  assert.equal(Object.hasOwn(result[0], 'placement_status'), false)
})

test('returns Rack Placement detail without deriving an active status', async () => {
  const service = createRackPlacementService({
    readOnlyTransaction: (operation) => operation({
      async query() { return { rows: [row()] } },
    }),
  })

  const result = await service.getRackPlacement(rackPlacementId)
  assert.equal(result.id, rackPlacementId)
  assert.equal(result.rack.id, rackId)
  assert.equal(result.device.id, deviceId)
  assert.equal(result.site.id, siteId)
  assert.equal(result.occupiedTo, null)
  assert.equal(Object.hasOwn(result, 'active'), false)
})

test('rejects invalid IDs before database access and reports unknown valid IDs', async () => {
  let transactionCount = 0
  const service = createRackPlacementService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [] } } })
    },
  })

  await assert.rejects(service.getRackPlacement('not-a-uuid'), {
    code: 'INVALID_RACK_PLACEMENT_ID',
    statusCode: 422,
  })
  assert.equal(transactionCount, 0)
  await assert.rejects(service.getRackPlacement(rackPlacementId), {
    code: 'RACK_PLACEMENT_NOT_FOUND',
    statusCode: 404,
  })
  assert.equal(transactionCount, 1)
})

test('rejects missing related Site, Rack, or Device rather than dropping the placement', async () => {
  for (const overrides of [
    { site_id: null, site_code: null, site_display_name: null },
    { rack_id: null, rack_code: null, rack_name: null, rack_capacity_units: null },
    { device_id: null, device_name: null, device_status: null },
  ]) {
    const service = createRackPlacementService({
      readOnlyTransaction: (operation) => operation({
        async query() { return { rows: [{ ...row(), ...overrides }] } },
      }),
    })
    await assert.rejects(service.listRackPlacements(), {
      code: 'RACK_PLACEMENT_INTEGRITY_ERROR',
      statusCode: 500,
    })
  }
})

test('forwards only sanitized database errors', async () => {
  const service = createRackPlacementService({
    readOnlyTransaction: (operation) => operation({
      async query() { throw new Error('private database details') },
    }),
  })

  await assert.rejects(service.getRackPlacement(rackPlacementId), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /private database details/)
    return true
  })
})
