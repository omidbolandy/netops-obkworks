import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeviceRepository } from '../../src/repositories/deviceRepository.js'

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

test('lists Devices with related Site and Device Type fields in deterministic order', async () => {
  const { client, calls } = createClient([])
  const repository = createDeviceRepository(client)

  assert.deepEqual(await repository.listDevices(), [])
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /FROM devices AS device/)
  assert.match(calls[0].text, /JOIN sites AS site ON site\.id = device\.site_id/)
  assert.match(calls[0].text, /JOIN device_types AS device_type ON device_type\.id = device\.device_type_id/)
  assert.match(calls[0].text, /ORDER BY site\.code ASC, device\.name ASC, device\.id ASC/)
  assert.deepEqual(calls[0].values, [])
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('looks up a Device by parameterized identifier using schema ownership links', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createDeviceRepository(client)

  assert.deepEqual(await repository.findDeviceById(id), { id })
  assert.match(calls[0].text, /JOIN sites AS site ON site\.id = device\.site_id/)
  assert.match(calls[0].text, /JOIN device_types AS device_type ON device_type\.id = device\.device_type_id/)
  assert.match(calls[0].text, /WHERE device\.id = \$1/)
  assert.deepEqual(calls[0].values, [id])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('validates reference rows and creates Devices with explicit active status', async () => {
  const siteId = '00000000-0000-4000-8000-000000000002'
  const deviceTypeId = '00000000-0000-4000-8000-000000000003'
  const id = '00000000-0000-4000-8000-000000000004'
  const calls = []
  const client = {
    async query(text, values) {
      calls.push({ text, values })
      if (text.includes('FROM sites')) return { rows: [{ id: siteId, is_active: true }] }
      if (text.includes('FROM device_types')) return { rows: [{ id: deviceTypeId, is_active: true }] }
      return { rows: [{ id }] }
    },
  }
  const repository = createDeviceRepository(client)

  assert.deepEqual(await repository.findSiteReferenceById(siteId), { id: siteId, is_active: true })
  assert.deepEqual(await repository.findDeviceTypeReferenceById(deviceTypeId), {
    id: deviceTypeId,
    is_active: true,
  })
  assert.deepEqual(await repository.createDevice({
    id,
    siteId,
    deviceTypeId,
    name: 'Router',
    hostname: null,
    manufacturer: null,
    model: null,
    serialNumber: null,
  }), { id })

  const insert = calls[2]
  assert.match(insert.text, /INSERT INTO devices/)
  assert.match(insert.text, /status[\s\S]*'active'/)
  assert.deepEqual(insert.values, [id, siteId, deviceTypeId, 'Router', null, null, null, null])
  assert.doesNotMatch(insert.text, /\b(?:DELETE|TRUNCATE)\b/i)
})

test('updates only parameterized mutable fields and uses IS DISTINCT FROM for no-op detection', async () => {
  const id = '00000000-0000-4000-8000-000000000004'
  const calls = []
  const repository = createDeviceRepository({
    async query(text, values) {
      calls.push({ text, values })
      return { rows: [{ id }] }
    },
  })

  assert.deepEqual(await repository.updateDevice(id, { hostname: null, serialNumber: 'SN-2' }), { id })
  assert.match(calls[0].text, /hostname = \$1, serial_number = \$2/)
  assert.match(calls[0].text, /hostname IS DISTINCT FROM \$1 OR serial_number IS DISTINCT FROM \$2/)
  assert.deepEqual(calls[0].values, [null, 'SN-2', id])

  assert.deepEqual(await repository.updateDeviceStatus(id, 'maintenance'), { id })
  assert.match(calls[1].text, /status = \$1/)
  assert.match(calls[1].text, /status IS DISTINCT FROM \$1/)
  assert.deepEqual(calls[1].values, ['maintenance', id])
})
