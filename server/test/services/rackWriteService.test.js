import assert from 'node:assert/strict'
import test from 'node:test'
import { createRackService } from '../../src/services/rackService.js'
import { createRackPlacementService } from '../../src/services/rackPlacementService.js'

const rackId = '00000000-0000-4000-8000-000000000001'
const otherRackId = '00000000-0000-4000-8000-000000000002'
const siteId = '00000000-0000-4000-8000-000000000003'
const deviceId = '00000000-0000-4000-8000-000000000004'
const placementId = '00000000-0000-4000-8000-000000000005'
const requestId = '00000000-0000-4000-8000-000000000007'
const actor = {
  userId: '00000000-0000-4000-8000-000000000006',
  role: 'network-engineer',
  trusted: true,
}

function rackRow(id = rackId) {
  return {
    id,
    site_id: siteId,
    site_code: 'HQ',
    site_display_name: 'Headquarters',
    site_is_active: true,
    code: 'RACK-01',
    name: 'Core Rack',
    capacity_units: 42,
    location: null,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
  }
}

function placementRow() {
  return {
    id: placementId,
    site_id: siteId,
    site_code: 'HQ',
    site_display_name: 'Headquarters',
    site_is_active: true,
    rack_id: rackId,
    rack_code: 'RACK-01',
    rack_name: 'Core Rack',
    rack_capacity_units: 42,
    device_id: deviceId,
    device_name: 'Edge Router',
    device_hostname: 'edge-01',
    device_status: 'active',
    start_unit: 1,
    end_unit: 2,
    occupied_from: new Date('2026-01-01T00:00:00Z'),
    occupied_to: null,
    created_at: new Date('2026-01-01T00:00:00Z'),
  }
}

function createTransaction(responses) {
  const calls = []
  const client = {
    async query(text, values = []) {
      calls.push({ text, values })
      const response = responses.shift()
      assert.ok(response, `Unexpected query: ${text}`)
      return typeof response === 'function' ? response(text, values) : response
    },
  }
  return {
    calls,
    client,
    integrityTransaction: (operation) => operation(client),
  }
}

function trustedActor(actorContext) {
  return actorContext?.trusted === true
}

test('creates a Rack only for an active Site and audits the inserted identity', async () => {
  const transaction = createTransaction([
    { rows: [{ id: siteId, is_active: true }] },
    { rows: [{ id: rackId }] },
    { rows: [rackRow()] },
  ])
  const auditEvents = []
  const service = createRackService({
    integrityTransaction: transaction.integrityTransaction,
    isTrustedActor: trustedActor,
    makeRackId: () => rackId,
    writeAudit: async (_client, event) => auditEvents.push(event),
  })

  const result = await service.createRack({
    siteId,
    code: 'RACK-01',
    name: '  Core Rack  ',
    capacityUnits: 42,
  }, actor, requestId)

  assert.equal(result.id, rackId)
  assert.equal(transaction.calls.length, 3)
  assert.match(transaction.calls[0].text, /FROM sites[\s\S]*FOR UPDATE/)
  assert.match(transaction.calls[1].text, /INSERT INTO racks/)
  assert.deepEqual(transaction.calls[1].values, [
    rackId, siteId, 'RACK-01', 'Core Rack', 42, null,
  ])
  assert.deepEqual(auditEvents, [{
    type: 'rack.created',
    actorUserId: actor.userId,
    resourceId: rackId,
    requestId,
  }])
})

test('inactive Site prevents Rack creation before mutation or Audit', async () => {
  const transaction = createTransaction([{ rows: [{ id: siteId, is_active: false }] }])
  const auditEvents = []
  const service = createRackService({
    integrityTransaction: transaction.integrityTransaction,
    isTrustedActor: trustedActor,
    writeAudit: async (_client, event) => auditEvents.push(event),
  })

  await assert.rejects(service.createRack({
    siteId,
    code: 'RACK-01',
    name: 'Core Rack',
    capacityUnits: 42,
  }, actor), { code: 'SITE_INACTIVE', statusCode: 409 })
  assert.equal(transaction.calls.length, 1)
  assert.deepEqual(auditEvents, [])
})

test('Rack Audit failure rolls back the write and retains the trusted Request ID', async () => {
  const transaction = createTransaction([
    { rows: [{ id: siteId, is_active: true }] },
    { rows: [{ id: rackId }] },
  ])
  let rollbackCount = 0
  let auditRequestId
  const service = createRackService({
    integrityTransaction: async (operation) => {
      try {
        return await operation(transaction.client)
      } catch (error) {
        rollbackCount += 1
        throw error
      }
    },
    isTrustedActor: trustedActor,
    makeRackId: () => rackId,
    writeAudit: async (_client, event) => {
      auditRequestId = event.requestId
      throw new Error('audit unavailable')
    },
  })

  await assert.rejects(service.createRack({
    siteId,
    code: 'RACK-01',
    name: 'Core Rack',
    capacityUnits: 42,
  }, actor, requestId), /audit unavailable/)

  assert.equal(rollbackCount, 1)
  assert.equal(auditRequestId, requestId)
})

test('Rack capacity cannot be reduced below any existing Placement', async () => {
  const transaction = createTransaction([
    { rows: [{ ...rackRow(), capacity_units: 42 }] },
    { rows: [{ maximum_end_unit: 30 }] },
  ])
  const auditEvents = []
  const service = createRackService({
    integrityTransaction: transaction.integrityTransaction,
    isTrustedActor: trustedActor,
    writeAudit: async (_client, event) => auditEvents.push(event),
  })

  await assert.rejects(service.updateRack(rackId, { capacityUnits: 20 }, actor), {
    code: 'RACK_CAPACITY_CONFLICT',
    statusCode: 409,
  })
  assert.match(transaction.calls[0].text, /FOR UPDATE OF rack/)
  assert.match(transaction.calls[1].text, /MAX\(end_unit\)/)
  assert.equal(transaction.calls.some(({ text }) => /\bUPDATE racks\b/i.test(text)), false)
  assert.deepEqual(auditEvents, [])
})

test('unchanged Rack Update does not emit a duplicate Audit event', async () => {
  const transaction = createTransaction([
    { rows: [{ ...rackRow(), capacity_units: 42 }] },
    { rows: [] },
    { rows: [rackRow()] },
  ])
  const auditEvents = []
  const service = createRackService({
    integrityTransaction: transaction.integrityTransaction,
    isTrustedActor: trustedActor,
    writeAudit: async (_client, event) => auditEvents.push(event),
  })

  const result = await service.updateRack(rackId, { name: 'Core Rack' }, actor)
  assert.equal(result.name, 'Core Rack')
  assert.equal(transaction.calls.some(({ text }) => /\bUPDATE racks\b/i.test(text)), true)
  assert.deepEqual(auditEvents, [])
})

test('Placement creation locks Site, then Rack and Device before overlap checks, then audits request ID', async () => {
  const transaction = createTransaction([
    { rows: [{ id: siteId, is_active: true }] },
    { rows: [{ id: rackId, site_id: siteId, capacity_units: 42, site_is_active: true }] },
    { rows: [{ id: deviceId, site_id: siteId, status: 'maintenance' }] },
    { rows: [] },
    { rows: [] },
    { rows: [{ id: placementId }] },
    { rows: [placementRow()] },
  ])
  const auditEvents = []
  const occupiedFrom = new Date('2026-02-01T12:00:00.000Z')
  const service = createRackPlacementService({
    integrityTransaction: transaction.integrityTransaction,
    isTrustedActor: trustedActor,
    makeRackPlacementId: () => placementId,
    now: () => occupiedFrom,
    writeAudit: async (_client, event) => auditEvents.push(event),
  })

  const result = await service.createRackPlacement({
    rackId,
    deviceId,
    startUnit: 1,
    endUnit: 2,
  }, actor, requestId)

  assert.equal(result.id, placementId)
  assert.match(transaction.calls[0].text, /FOR UPDATE OF site/)
  assert.match(transaction.calls[1].text, /FOR UPDATE OF rack/)
  assert.match(transaction.calls[2].text, /FROM devices[\s\S]*FOR UPDATE/)
  assert.match(transaction.calls[3].text, /FROM rack_placements/)
  assert.match(transaction.calls[4].text, /WHERE device_id = \$1/)
  assert.match(transaction.calls[5].text, /INSERT INTO rack_placements/)
  assert.deepEqual(transaction.calls[5].values, [
    placementId, siteId, rackId, deviceId, 1, 2, occupiedFrom,
  ])
  assert.deepEqual(auditEvents, [{
    type: 'rack_placement.created',
    actorUserId: actor.userId,
    resourceId: placementId,
    requestId,
  }])
})

test('inactive Site locked before the Rack prevents Placement creation', async () => {
  const transaction = createTransaction([{ rows: [{ id: siteId, is_active: false }] }])
  const auditEvents = []
  const service = createRackPlacementService({
    integrityTransaction: transaction.integrityTransaction,
    isTrustedActor: trustedActor,
    writeAudit: async (_client, event) => auditEvents.push(event),
  })

  await assert.rejects(service.createRackPlacement({
    rackId,
    deviceId,
    startUnit: 1,
    endUnit: 2,
  }, actor), { code: 'SITE_INACTIVE', statusCode: 409 })
  assert.equal(transaction.calls.length, 1)
  assert.equal(transaction.calls.some(({ text }) => /INSERT INTO rack_placements/.test(text)), false)
  assert.deepEqual(auditEvents, [])
})

test('Device overlap across Racks prevents Placement mutation and Audit', async () => {
  const transaction = createTransaction([
    { rows: [{ id: siteId, is_active: true }] },
    { rows: [{ id: otherRackId, site_id: siteId, capacity_units: 42, site_is_active: true }] },
    { rows: [{ id: deviceId, site_id: siteId, status: 'active' }] },
    { rows: [] },
    { rows: [{ id: placementId }] },
  ])
  const auditEvents = []
  const service = createRackPlacementService({
    integrityTransaction: transaction.integrityTransaction,
    isTrustedActor: trustedActor,
    makeRackPlacementId: () => otherRackId,
    now: () => new Date('2026-02-01T12:00:00.000Z'),
    writeAudit: async (_client, event) => auditEvents.push(event),
  })

  await assert.rejects(service.createRackPlacement({
    rackId: otherRackId,
    deviceId,
    startUnit: 5,
    endUnit: 8,
  }, actor), { code: 'DEVICE_PLACEMENT_OVERLAP', statusCode: 409 })
  assert.equal(transaction.calls.some(({ text }) => /INSERT INTO rack_placements/.test(text)), false)
  assert.deepEqual(auditEvents, [])
})

test('inactive Device cannot receive a Placement', async () => {
  const transaction = createTransaction([
    { rows: [{ id: siteId, is_active: true }] },
    { rows: [{ id: rackId, site_id: siteId, capacity_units: 42, site_is_active: true }] },
    { rows: [{ id: deviceId, site_id: siteId, status: 'inactive' }] },
  ])
  const auditEvents = []
  const service = createRackPlacementService({
    integrityTransaction: transaction.integrityTransaction,
    isTrustedActor: trustedActor,
    now: () => new Date('2026-02-01T12:00:00.000Z'),
    writeAudit: async (_client, event) => auditEvents.push(event),
  })

  await assert.rejects(service.createRackPlacement({
    rackId,
    deviceId,
    startUnit: 1,
    endUnit: 2,
  }, actor), { code: 'DEVICE_INACTIVE', statusCode: 409 })
  assert.equal(transaction.calls.some(({ text }) => /INSERT INTO rack_placements/.test(text)), false)
  assert.deepEqual(auditEvents, [])
})

test('Placement End locks Rack before Placement and stores only the generated end time', async () => {
  const occupiedTo = new Date('2026-02-01T12:00:00.000Z')
  const transaction = createTransaction([
    { rows: [{ id: placementId, rack_id: rackId }] },
    { rows: [{ id: rackId, site_id: siteId, capacity_units: 42, site_is_active: false }] },
    { rows: [{
      id: placementId,
      rack_id: rackId,
      occupied_from: new Date('2026-01-01T00:00:00.000Z'),
      occupied_to: null,
    }] },
    { rows: [{ id: placementId }] },
    { rows: [{ ...placementRow(), occupied_to: occupiedTo }] },
  ])
  const auditEvents = []
  const service = createRackPlacementService({
    integrityTransaction: transaction.integrityTransaction,
    isTrustedActor: trustedActor,
    now: () => occupiedTo,
    writeAudit: async (_client, event) => auditEvents.push(event),
  })

  const result = await service.endRackPlacement(placementId, actor, requestId)
  assert.equal(result.occupiedTo, occupiedTo)
  assert.match(transaction.calls[1].text, /FOR UPDATE OF rack/)
  assert.match(transaction.calls[2].text, /FROM rack_placements[\s\S]*FOR UPDATE/)
  assert.match(transaction.calls[3].text, /SET occupied_to = \$2/)
  assert.deepEqual(transaction.calls[3].values, [placementId, occupiedTo])
  assert.deepEqual(auditEvents, [{
    type: 'rack_placement.ended',
    actorUserId: actor.userId,
    resourceId: placementId,
    requestId,
  }])
})

test('Placement End rejects non-increasing server time without mutation or Audit', async () => {
  const start = new Date('2026-02-01T12:00:00.000Z')
  const transaction = createTransaction([
    { rows: [{ id: placementId, rack_id: rackId }] },
    { rows: [{ id: rackId, site_id: siteId, capacity_units: 42, site_is_active: true }] },
    { rows: [{ id: placementId, rack_id: rackId, occupied_from: start, occupied_to: null }] },
  ])
  const auditEvents = []
  const service = createRackPlacementService({
    integrityTransaction: transaction.integrityTransaction,
    isTrustedActor: trustedActor,
    now: () => start,
    writeAudit: async (_client, event) => auditEvents.push(event),
  })

  await assert.rejects(service.endRackPlacement(placementId, actor), {
    code: 'INVALID_PLACEMENT_END_TIME',
    statusCode: 409,
  })
  assert.equal(transaction.calls.some(({ text }) => /\bUPDATE rack_placements\b/i.test(text)), false)
  assert.deepEqual(auditEvents, [])
})

test('Audit failure after Placement insert fails the same integrity transaction', async () => {
  const transaction = createTransaction([
    { rows: [{ id: siteId, is_active: true }] },
    { rows: [{ id: rackId, site_id: siteId, capacity_units: 42, site_is_active: true }] },
    { rows: [{ id: deviceId, site_id: siteId, status: 'active' }] },
    { rows: [] },
    { rows: [] },
    { rows: [{ id: placementId }] },
  ])
  let rollbackCount = 0
  const service = createRackPlacementService({
    integrityTransaction: async (operation) => {
      try {
        return await operation(transaction.client)
      } catch (error) {
        rollbackCount += 1
        throw error
      }
    },
    isTrustedActor: trustedActor,
    makeRackPlacementId: () => placementId,
    now: () => new Date('2026-02-01T12:00:00.000Z'),
    writeAudit: async (_client, event) => {
      assert.equal(event.requestId, requestId)
      throw new Error('audit unavailable')
    },
  })

  await assert.rejects(service.createRackPlacement({
    rackId,
    deviceId,
    startUnit: 1,
    endUnit: 2,
  }, actor, requestId), /audit unavailable/)
  assert.equal(transaction.calls.some(({ text }) => /INSERT INTO rack_placements/.test(text)), true)
  assert.equal(rollbackCount, 1)
})
