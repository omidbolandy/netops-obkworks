import assert from 'node:assert/strict'
import test from 'node:test'
import { createRackRepository } from '../../src/repositories/rackRepository.js'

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

test('lists Racks with schema fields, Site relationship, and deterministic ordering', async () => {
  const { client, calls } = createClient([])
  const repository = createRackRepository(client)

  assert.deepEqual(await repository.listRacks(), [])
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /FROM racks AS rack/)
  assert.match(calls[0].text, /JOIN sites AS site ON site\.id = rack\.site_id/)
  assert.match(calls[0].text, /rack\.capacity_units/)
  assert.match(calls[0].text, /rack\.location/)
  assert.match(calls[0].text, /ORDER BY site\.code ASC, rack\.code ASC, rack\.id ASC/)
  assert.deepEqual(calls[0].values, [])
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('looks up Rack by parameterized identifier using declared Site foreign key', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createRackRepository(client)

  assert.deepEqual(await repository.findRackById(id), { id })
  assert.match(calls[0].text, /JOIN sites AS site ON site\.id = rack\.site_id/)
  assert.match(calls[0].text, /WHERE rack\.id = \$1/)
  assert.deepEqual(calls[0].values, [id])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('locks Site before Rack creation and inserts only approved Rack fields', async () => {
  const { client, calls } = createClient([{ id: 'site-id', is_active: true }])
  const repository = createRackRepository(client)

  assert.deepEqual(await repository.findSiteForCreate('site-id'), {
    id: 'site-id',
    is_active: true,
  })
  assert.match(calls[0].text, /FROM sites[\s\S]*FOR UPDATE/)
  assert.deepEqual(calls[0].values, ['site-id'])
})

test('Rack update locks the Rack and changes only supplied mutable columns', async () => {
  const { client, calls } = createClient([{ id: 'rack-id' }])
  const repository = createRackRepository(client)

  await repository.findRackForUpdate('rack-id')
  await repository.updateRack('rack-id', { name: 'Updated Rack', location: null })

  assert.match(calls[0].text, /FOR UPDATE OF rack/)
  assert.match(calls[1].text, /SET name = \$1, location = \$2, updated_at = CURRENT_TIMESTAMP/)
  assert.match(calls[1].text, /name IS DISTINCT FROM \$1 OR location IS DISTINCT FROM \$2/)
  assert.deepEqual(calls[1].values, ['Updated Rack', null, 'rack-id'])
})
