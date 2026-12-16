import assert from 'node:assert/strict'
import test from 'node:test'
import { createVlanRepository } from '../../src/repositories/vlanRepository.js'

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

test('lists VLANs with Site-owned membership aggregation and deterministic ordering', async () => {
  const { client, calls } = createClient([])
  const repository = createVlanRepository(client)

  assert.deepEqual(await repository.listVlans(), [])
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /FROM vlans AS vlan/)
  assert.match(calls[0].text, /site\.id = vlan\.site_id/)
  assert.match(calls[0].text, /LEFT JOIN LATERAL/)
  assert.match(calls[0].text, /FROM interface_vlan_memberships AS membership/)
  assert.match(calls[0].text, /membership\.site_id = vlan\.site_id/)
  assert.match(calls[0].text, /membership\.vlan_id = vlan\.id/)
  assert.match(calls[0].text, /network_interface\.site_id = membership\.site_id/)
  assert.match(calls[0].text, /device\.site_id = network_interface\.site_id/)
  assert.match(calls[0].text, /membership\.membership_mode/)
  assert.match(
    calls[0].text,
    /ORDER BY network_interface\.name ASC, membership\.membership_mode ASC, membership\.id ASC/,
  )
  assert.match(
    calls[0].text,
    /ORDER BY site\.code ASC, vlan\.vlan_number ASC, vlan\.id ASC/,
  )
  assert.deepEqual(calls[0].values, [])
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('finds a VLAN using a parameterized identifier', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createVlanRepository(client)

  assert.deepEqual(await repository.findVlanById(id), { id })
  assert.match(calls[0].text, /WHERE vlan\.id = \$1/)
  assert.deepEqual(calls[0].values, [id])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('locks Site before Create and targets the exact Site-scoped uniqueness constraint', async () => {
  const { client, calls } = createClient([{ id: 'site-id', is_active: true }])
  const repository = createVlanRepository(client)

  assert.deepEqual(await repository.findSiteForCreate('site-id'), {
    id: 'site-id',
    is_active: true,
  })
  assert.match(calls[0].text, /FROM sites\s+WHERE id = \$1\s+FOR UPDATE/)
  assert.deepEqual(calls[0].values, ['site-id'])

  await repository.createVlan({
    id: 'vlan-id',
    siteId: 'site-id',
    vlanNumber: 120,
    name: 'Production',
    description: null,
  })
  assert.match(calls[1].text, /ON CONFLICT ON CONSTRAINT uq_vlans_site_number DO NOTHING/)
  assert.deepEqual(calls[1].values, [
    'vlan-id',
    'site-id',
    120,
    'Production',
    null,
  ])
})

test('locks target VLAN before Update and limits SQL to mutable columns with no-op detection', async () => {
  const { client, calls } = createClient([{ id: 'vlan-id' }])
  const repository = createVlanRepository(client)

  assert.deepEqual(await repository.findVlanForUpdate('vlan-id'), { id: 'vlan-id' })
  assert.match(calls[0].text, /FROM vlans\s+WHERE id = \$1\s+FOR UPDATE/)
  await repository.updateVlan('vlan-id', { name: 'Production', description: null })
  assert.match(calls[1].text, /SET name = \$1, description = \$2, updated_at = CURRENT_TIMESTAMP/)
  assert.match(calls[1].text, /name IS DISTINCT FROM \$1 OR description IS DISTINCT FROM \$2/)
  assert.deepEqual(calls[1].values, ['Production', null, 'vlan-id'])
  assert.doesNotMatch(calls[1].text, /site_id\s*=|vlan_number\s*=/)
})
