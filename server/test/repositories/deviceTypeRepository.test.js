import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeviceTypeRepository } from '../../src/repositories/deviceTypeRepository.js'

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

test('lists Device Types using only schema fields and deterministic ordering', async () => {
  const { client, calls } = createClient([])
  const repository = createDeviceTypeRepository(client)

  assert.deepEqual(await repository.listDeviceTypes(), [])
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /SELECT[\s\S]*id,[\s\S]*code,[\s\S]*display_name,[\s\S]*is_active,[\s\S]*created_at,[\s\S]*updated_at/)
  assert.match(calls[0].text, /FROM device_types\s+ORDER BY code ASC, id ASC/)
  assert.deepEqual(calls[0].values, [])
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('looks up a Device Type by a parameterized identifier', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createDeviceTypeRepository(client)

  assert.deepEqual(await repository.findDeviceTypeById(id), { id })
  assert.match(calls[0].text, /WHERE id = \$1/)
  assert.deepEqual(calls[0].values, [id])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('creates Device Types with parameterized fields and relies on the unique code constraint', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id, code: 'router', display_name: 'Router' }])
  const repository = createDeviceTypeRepository(client)

  assert.deepEqual(await repository.createDeviceType({
    id,
    code: 'router',
    displayName: 'Router',
  }), { id, code: 'router', display_name: 'Router' })
  assert.match(calls[0].text, /INSERT INTO device_types \(id, code, display_name\)/)
  assert.match(calls[0].text, /ON CONFLICT \(code\) DO NOTHING\s+RETURNING/)
  assert.deepEqual(calls[0].values, [id, 'router', 'Router'])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
})

test('updates only display name and deactivates without deleting Device Types', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createDeviceTypeRepository(client)

  await repository.updateDeviceTypeDisplayName(id, 'New Router')
  await repository.deactivateDeviceType(id)

  assert.match(calls[0].text, /SET display_name = \$1, updated_at = CURRENT_TIMESTAMP/)
  assert.deepEqual(calls[0].values, ['New Router', id])
  assert.match(calls[1].text, /SET is_active = false, updated_at = CURRENT_TIMESTAMP/)
  assert.deepEqual(calls[1].values, [id])
  assert.ok(calls.every(({ text }) => !/\bDELETE\b|\bTRUNCATE\b/i.test(text)))
})
