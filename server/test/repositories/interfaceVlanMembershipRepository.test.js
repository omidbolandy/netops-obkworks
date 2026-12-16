import assert from 'node:assert/strict'
import test from 'node:test'
import { createInterfaceVlanMembershipRepository } from '../../src/repositories/interfaceVlanMembershipRepository.js'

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

test('lists one row per Membership with composite Site ownership and deterministic ordering', async () => {
  const { client, calls } = createClient([])
  const repository = createInterfaceVlanMembershipRepository(client)

  assert.deepEqual(await repository.listInterfaceVlanMemberships(), [])
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /FROM interface_vlan_memberships AS membership/)
  assert.match(calls[0].text, /site\.id = membership\.site_id/)
  assert.match(calls[0].text, /network_interface\.site_id = membership\.site_id/)
  assert.match(calls[0].text, /network_interface\.id = membership\.interface_id/)
  assert.match(calls[0].text, /device\.site_id = network_interface\.site_id/)
  assert.match(calls[0].text, /device\.id = network_interface\.device_id/)
  assert.match(calls[0].text, /vlan\.site_id = membership\.site_id/)
  assert.match(calls[0].text, /vlan\.id = membership\.vlan_id/)
  assert.match(calls[0].text, /membership\.membership_mode/)
  assert.match(
    calls[0].text,
    /ORDER BY site\.code ASC, network_interface\.name ASC,\s*vlan\.vlan_number ASC, membership\.membership_mode ASC, membership\.id ASC/,
  )
  assert.deepEqual(calls[0].values, [])
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
  assert.doesNotMatch(calls[0].text, /GROUP BY/i)
})

test('finds a Membership using a parameterized identifier', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createInterfaceVlanMembershipRepository(client)

  assert.deepEqual(await repository.findInterfaceVlanMembershipById(id), { id })
  assert.match(calls[0].text, /WHERE membership\.id = \$1/)
  assert.deepEqual(calls[0].values, [id])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('locks Site-owned Interface, Device, and Site before Membership Create', async () => {
  const { client, calls } = createClient([{ id: 'interface-id' }])
  const repository = createInterfaceVlanMembershipRepository(client)

  assert.deepEqual(await repository.findInterfaceForCreate('interface-id'), { id: 'interface-id' })
  assert.match(calls[0].text, /JOIN sites AS site/)
  assert.match(calls[0].text, /JOIN devices AS device/)
  assert.match(calls[0].text, /FOR UPDATE OF site, device, network_interface/)
  assert.deepEqual(calls[0].values, ['interface-id'])
})

test('uses parameterized Membership write statements and locks before Update/Remove', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createInterfaceVlanMembershipRepository(client)

  await repository.findVlanForCreate('site-id', 'vlan-id')
  assert.match(calls.at(-1).text, /WHERE site_id = \$1 AND id = \$2\s+FOR UPDATE/)
  assert.deepEqual(calls.at(-1).values, ['site-id', 'vlan-id'])

  await repository.createInterfaceVlanMembership({
    id,
    siteId: 'site-id',
    interfaceId: 'interface-id',
    vlanId: 'vlan-id',
    membershipMode: 'tagged',
  })
  assert.match(calls.at(-1).text, /INSERT INTO interface_vlan_memberships/)
  assert.deepEqual(calls.at(-1).values, [
    id, 'site-id', 'interface-id', 'vlan-id', 'tagged',
  ])

  await repository.findInterfaceVlanMembershipForUpdate(id)
  assert.match(calls.at(-1).text, /WHERE id = \$1\s+FOR UPDATE/)
  await repository.updateInterfaceVlanMembershipMode(id, 'native')
  assert.match(calls.at(-1).text, /membership_mode IS DISTINCT FROM \$1/)
  assert.deepEqual(calls.at(-1).values, ['native', id])
  await repository.removeInterfaceVlanMembership(id)
  assert.match(calls.at(-1).text, /DELETE FROM interface_vlan_memberships/)
  assert.deepEqual(calls.at(-1).values, [id])
})
