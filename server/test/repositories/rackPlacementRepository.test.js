import assert from 'node:assert/strict'
import test from 'node:test'
import { createRackPlacementRepository } from '../../src/repositories/rackPlacementRepository.js'

function createClient(rows = []) {
  const calls = []
  return {
    calls,
    client: {
      async query(text, values) {
        calls.push({ text, values })
        return { rows }
      },
    },
  }
}

test('lists placements with composite Site ownership joins and deterministic ordering', async () => {
  const { client, calls } = createClient([])
  const repository = createRackPlacementRepository(client)

  assert.deepEqual(await repository.listRackPlacements(), [])
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /FROM rack_placements AS placement/)
  assert.match(calls[0].text, /LEFT JOIN sites AS site ON site\.id = placement\.site_id/)
  assert.match(calls[0].text, /rack\.site_id = placement\.site_id[\s\S]*rack\.id = placement\.rack_id/)
  assert.match(calls[0].text, /device\.site_id = placement\.site_id[\s\S]*device\.id = placement\.device_id/)
  assert.match(calls[0].text, /placement\.occupied_from/)
  assert.match(calls[0].text, /placement\.occupied_to/)
  assert.match(
    calls[0].text,
    /ORDER BY site\.code ASC, rack\.code ASC, device\.name ASC,\s*placement\.start_unit ASC, placement\.occupied_from ASC, placement\.id ASC/,
  )
  assert.deepEqual(calls[0].values, [])
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('finds a Rack Placement using a parameterized identifier', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createRackPlacementRepository(client)

  assert.deepEqual(await repository.findRackPlacementById(id), { id })
  assert.match(calls[0].text, /WHERE placement\.id = \$1/)
  assert.deepEqual(calls[0].values, [id])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('locks the owning Site before Placement Create checks Rack and Device', async () => {
  const rackId = '00000000-0000-4000-8000-000000000001'
  const site = { id: '00000000-0000-4000-8000-000000000002', is_active: true }
  const { client, calls } = createClient([site])
  const repository = createRackPlacementRepository(client)

  assert.deepEqual(await repository.findSiteForRackCreate(rackId), site)
  assert.match(calls[0].text, /FROM sites AS site[\s\S]*JOIN racks AS rack/)
  assert.match(calls[0].text, /WHERE rack\.id = \$1[\s\S]*FOR UPDATE OF site/)
  assert.deepEqual(calls[0].values, [rackId])
})

test('checks Rack unit and Device time overlap with parameterized values', async () => {
  const occupiedFrom = new Date('2026-02-01T12:00:00Z')
  const { client, calls } = createClient([])
  const repository = createRackPlacementRepository(client)

  await repository.findOverlappingRackPlacement('rack-id', 3, 5, occupiedFrom)
  await repository.findOverlappingDevicePlacement('device-id', occupiedFrom)

  assert.match(calls[0].text, /start_unit <= \$3/)
  assert.match(calls[0].text, /end_unit >= \$2/)
  assert.match(calls[0].text, /occupied_to IS NULL OR occupied_to > \$4/)
  assert.deepEqual(calls[0].values, ['rack-id', 3, 5, occupiedFrom])
  assert.match(calls[1].text, /WHERE device_id = \$1/)
  assert.match(calls[1].text, /occupied_to IS NULL OR occupied_to > \$2/)
  assert.deepEqual(calls[1].values, ['device-id', occupiedFrom])
})

test('Placement End uses a locked Rack-first caller sequence and changes only occupied_to', async () => {
  const { client, calls } = createClient([{ id: 'placement-id' }])
  const repository = createRackPlacementRepository(client)

  await repository.findRackPlacementReference('placement-id')
  await repository.findRackPlacementForUpdate('placement-id')
  await repository.endRackPlacement('placement-id', new Date('2026-02-01T12:00:00Z'))

  assert.match(calls[0].text, /WHERE id = \$1/)
  assert.match(calls[1].text, /FOR UPDATE/)
  assert.match(calls[2].text, /SET occupied_to = \$2/)
  assert.match(calls[2].text, /occupied_to IS NULL/)
  assert.deepEqual(calls[2].values, [
    'placement-id',
    new Date('2026-02-01T12:00:00Z'),
  ])
})
