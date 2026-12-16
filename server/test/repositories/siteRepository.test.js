import assert from 'node:assert/strict'
import test from 'node:test'
import { createSiteRepository } from '../../src/repositories/siteRepository.js'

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

test('lists Sites using only schema fields and deterministic ordering', async () => {
  const { client, calls } = createClient([])
  const repository = createSiteRepository(client)

  assert.deepEqual(await repository.listSites(), [])
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /SELECT[\s\S]*id,[\s\S]*code,[\s\S]*display_name,[\s\S]*address,[\s\S]*timezone,[\s\S]*site_type,[\s\S]*is_active,[\s\S]*created_at,[\s\S]*updated_at/)
  assert.match(calls[0].text, /FROM sites\s+ORDER BY code ASC, id ASC/)
  assert.deepEqual(calls[0].values, [])
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('looks up a Site by a parameterized identifier', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createSiteRepository(client)

  assert.deepEqual(await repository.findSiteById(id), { id })
  assert.match(calls[0].text, /WHERE id = \$1/)
  assert.deepEqual(calls[0].values, [id])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('locks a Site row before lifecycle mutation', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const row = { id, is_active: true }
  const { client, calls } = createClient([row])
  const repository = createSiteRepository(client)

  assert.deepEqual(await repository.findSiteForUpdate(id), row)
  assert.match(calls[0].text, /FROM sites[\s\S]*WHERE id = \$1[\s\S]*FOR UPDATE/)
  assert.deepEqual(calls[0].values, [id])
})

test('creates Sites with explicit nullable metadata and a parameterized code conflict target', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id, code: 'BRANCH-1' }])
  const repository = createSiteRepository(client)

  assert.deepEqual(await repository.createSite({
    id,
    code: 'BRANCH-1',
    displayName: 'Branch One',
    address: null,
    timezone: null,
    siteType: null,
  }), { id, code: 'BRANCH-1' })
  assert.match(calls[0].text, /INSERT INTO sites \(id, code, display_name, address, timezone, site_type\)/)
  assert.match(calls[0].text, /ON CONFLICT \(code\) DO NOTHING\s+RETURNING/)
  assert.deepEqual(calls[0].values, [id, 'BRANCH-1', 'Branch One', null, null, null])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
})

test('updates only Site display name and deactivates in place without DELETE', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createSiteRepository(client)

  await repository.updateSiteDisplayName(id, 'New Branch')
  await repository.deactivateSite(id)

  assert.match(calls[0].text, /SET display_name = \$1, updated_at = CURRENT_TIMESTAMP/)
  assert.match(calls[0].text, /display_name IS DISTINCT FROM \$1/)
  assert.deepEqual(calls[0].values, ['New Branch', id])
  assert.match(calls[1].text, /SET is_active = false, updated_at = CURRENT_TIMESTAMP/)
  assert.match(calls[1].text, /WHERE id = \$1 AND is_active = true/)
  assert.deepEqual(calls[1].values, [id])
  assert.ok(calls.every(({ text }) => !/\bDELETE\b|\bTRUNCATE\b/i.test(text)))
})
