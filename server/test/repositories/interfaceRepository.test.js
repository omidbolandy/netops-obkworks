import assert from 'node:assert/strict'
import test from 'node:test'
import { createInterfaceRepository } from '../../src/repositories/interfaceRepository.js'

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

test('lists Interfaces with schema-backed fields and stable Device/Site ordering', async () => {
  const { client, calls } = createClient([])
  const repository = createInterfaceRepository(client)

  assert.deepEqual(await repository.listInterfaces(), [])
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /FROM interfaces AS network_interface/)
  assert.match(calls[0].text, /JOIN devices AS device\s+ON device\.site_id = network_interface\.site_id\s+AND device\.id = network_interface\.device_id/)
  assert.match(calls[0].text, /JOIN sites AS site ON site\.id = network_interface\.site_id/)
  assert.match(calls[0].text, /administrative_status/)
  assert.match(calls[0].text, /vlan_mode/)
  assert.match(calls[0].text, /mac_address/)
  assert.doesNotMatch(calls[0].text, /operational_status/i)
  assert.match(
    calls[0].text,
    /ORDER BY site\.code ASC, device\.name ASC, network_interface\.name ASC, network_interface\.id ASC/,
  )
  assert.deepEqual(calls[0].values, [])
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('looks up Interface by parameterized identifier with composite ownership join', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createInterfaceRepository(client)

  assert.deepEqual(await repository.findInterfaceById(id), { id })
  assert.match(calls[0].text, /device\.site_id = network_interface\.site_id/)
  assert.match(calls[0].text, /device\.id = network_interface\.device_id/)
  assert.match(calls[0].text, /WHERE network_interface\.id = \$1/)
  assert.deepEqual(calls[0].values, [id])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('locks the referenced Device and Site and derives Create ownership from their relationship', async () => {
  const { client, calls } = createClient([{
    id: 'device-id',
    site_id: 'site-id',
    status: 'active',
    site_is_active: true,
  }])
  const repository = createInterfaceRepository(client)

  assert.deepEqual(await repository.findDeviceForCreate('device-id'), {
    id: 'device-id',
    site_id: 'site-id',
    status: 'active',
    site_is_active: true,
  })
  assert.match(calls[0].text, /FROM devices AS device\s+JOIN sites AS site ON site\.id = device\.site_id\s+WHERE device\.id = \$1\s+FOR UPDATE OF device, site/)
  assert.deepEqual(calls[0].values, ['device-id'])

  await repository.createInterface({
    id: 'interface-id',
    siteId: 'site-id',
    deviceId: 'device-id',
    name: 'Ethernet1',
    vlanMode: null,
    macAddress: null,
    description: null,
  })
  assert.match(calls[1].text, /administrative_status/)
  assert.match(calls[1].text, /VALUES \(\$1, \$2, \$3, \$4, 'enabled', \$5, \$6, \$7\)/)
  assert.deepEqual(calls[1].values, [
    'interface-id',
    'site-id',
    'device-id',
    'Ethernet1',
    null,
    null,
    null,
  ])
  assert.doesNotMatch(calls[1].text, /site-id|device-id|Ethernet1/)
})

test('updates only parameterized mutable fields and skips unchanged values', async () => {
  const { client, calls } = createClient([{ id: 'interface-id' }])
  const repository = createInterfaceRepository(client)

  await repository.updateInterface('interface-id', {
    administrativeStatus: 'disabled',
    vlanMode: null,
    description: null,
  })
  assert.match(calls[0].text, /administrative_status = \$1, vlan_mode = \$2, description = \$3/)
  assert.match(calls[0].text, /administrative_status IS DISTINCT FROM \$1/)
  assert.match(calls[0].text, /vlan_mode IS DISTINCT FROM \$2/)
  assert.match(calls[0].text, /description IS DISTINCT FROM \$3/)
  assert.match(calls[0].text, /AND \(administrative_status IS DISTINCT FROM \$1 OR vlan_mode IS DISTINCT FROM \$2 OR description IS DISTINCT FROM \$3\)/)
  assert.deepEqual(calls[0].values, ['disabled', null, null, 'interface-id'])
  assert.doesNotMatch(calls[0].text, /interface-id|disabled/)
})
