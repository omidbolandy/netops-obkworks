import assert from 'node:assert/strict'
import test from 'node:test'
import { createNetworkPrefixRepository } from '../../src/repositories/networkPrefixRepository.js'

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

test('lists schema-backed Prefix values with Site ownership and deterministic ordering', async () => {
  const { client, calls } = createClient([])
  const repository = createNetworkPrefixRepository(client)

  assert.deepEqual(await repository.listNetworkPrefixes(), [])
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /FROM network_prefixes AS network_prefix/)
  assert.match(calls[0].text, /LEFT JOIN sites AS site ON site\.id = network_prefix\.site_id/)
  assert.match(calls[0].text, /parent_prefix\.site_id = network_prefix\.site_id/)
  assert.match(calls[0].text, /parent_prefix\.id = network_prefix\.parent_prefix_id/)
  assert.match(calls[0].text, /network_prefix\.prefix/)
  assert.match(calls[0].text, /network_prefix\.retired_at/)
  assert.match(
    calls[0].text,
    /ORDER BY site\.code ASC, network_prefix\.prefix ASC, network_prefix\.id ASC/,
  )
  assert.deepEqual(calls[0].values, [])
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('finds a Prefix by parameterized identifier', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createNetworkPrefixRepository(client)

  assert.deepEqual(await repository.findNetworkPrefixById(id), { id })
  assert.match(calls[0].text, /WHERE network_prefix\.id = \$1/)
  assert.deepEqual(calls[0].values, [id])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('Retire dependency status counts every direct child, including retired children', async () => {
  const prefixId = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ has_children: true }])
  const repository = createNetworkPrefixRepository(client)

  assert.deepEqual(await repository.findRetireStatus(prefixId), { has_children: true })
  assert.match(calls[0].text, /child\.parent_prefix_id = network_prefixes\.id/)
  assert.doesNotMatch(calls[0].text, /child\.retired_at\s+IS\s+NULL/)
})

test('selects all direct children for replacement without changing child history or timestamps', async () => {
  const siteId = '00000000-0000-4000-8000-000000000003'
  const prefixId = '00000000-0000-4000-8000-000000000001'
  const retiredAt = new Date('2026-02-01T00:00:00Z')
  const children = [
    { id: '00000000-0000-4000-8000-000000000004', site_id: siteId, prefix: '10.20.0.0/17', retired_at: null },
    { id: '00000000-0000-4000-8000-000000000005', site_id: siteId, prefix: '10.20.128.0/17', retired_at: retiredAt },
  ]
  const { client, calls } = createClient(children)
  const repository = createNetworkPrefixRepository(client)

  assert.deepEqual(await repository.findDirectChildrenForReplacement(siteId, prefixId), children)
  assert.match(calls[0].text, /WHERE site_id = \$1 AND parent_prefix_id = \$2/)
  assert.doesNotMatch(calls[0].text, /retired_at\s+IS\s+NULL/)

  const replacementId = '00000000-0000-4000-8000-000000000002'
  const replacement = createNetworkPrefixRepository({
    async query(text, values) {
      calls.push({ text, values })
      if (text.startsWith('INSERT INTO network_prefixes')) return { rows: [{ id: replacementId }] }
      if (text.startsWith('UPDATE network_prefixes')) return { rows: [] }
      if (text.startsWith('UPDATE ip_addresses')) return { rows: [] }
      if (text.includes('WHERE network_prefix.id = $1')) return { rows: [{ id: replacementId }] }
      throw new Error(`Unexpected query: ${text}`)
    },
  })

  await replacement.replaceNetworkPrefix({
    originalPrefixId: prefixId,
    replacementPrefixId: replacementId,
    newSiteId: siteId,
    newParentPrefixId: null,
    replacementPrefix: '10.20.0.0/16',
    description: 'Replacement',
  })
  const childTransfer = calls.find(({ text }) => text.includes('SET parent_prefix_id = $1'))
  assert.ok(childTransfer)
  assert.doesNotMatch(childTransfer.text, /retired_at|updated_at/)
  assert.match(childTransfer.text, /WHERE site_id = \$2 AND parent_prefix_id = \$3/)
})

test('replaces a Prefix by transferring all direct children and IP references before retiring the original', async () => {
  const originalPrefixId = '00000000-0000-4000-8000-000000000001'
  const replacementPrefixId = '00000000-0000-4000-8000-000000000002'
  const siteId = '00000000-0000-4000-8000-000000000003'
  const { client, calls } = createClient([{ id: replacementPrefixId }])
  const repository = createNetworkPrefixRepository(client)

  await repository.replaceNetworkPrefix({
    originalPrefixId,
    replacementPrefixId,
    newSiteId: siteId,
    newParentPrefixId: null,
    replacementPrefix: '10.20.0.0/16',
    description: 'Replacement',
  })

  assert.equal(calls.length, 5)
  assert.match(calls[0].text, /INSERT INTO network_prefixes/)
  assert.deepEqual(calls[0].values, [
    replacementPrefixId,
    siteId,
    null,
    '10.20.0.0/16',
    'Replacement',
  ])
  assert.match(calls[1].text, /UPDATE network_prefixes\s+SET parent_prefix_id = \$1/)
  assert.doesNotMatch(calls[1].text, /retired_at\s+IS\s+NULL/)
  assert.doesNotMatch(calls[1].text, /updated_at\s*=/)
  assert.deepEqual(calls[1].values, [replacementPrefixId, siteId, originalPrefixId])
  assert.match(calls[2].text, /UPDATE ip_addresses\s+SET prefix_id = \$1/)
  assert.deepEqual(calls[2].values, [replacementPrefixId, siteId, originalPrefixId])
  assert.match(calls[3].text, /SET retired_at = CURRENT_TIMESTAMP/)
  assert.deepEqual(calls[3].values, [originalPrefixId])
  assert.match(calls[4].text, /WHERE network_prefix\.id = \$1/)
  assert.deepEqual(calls[4].values, [replacementPrefixId])
})
