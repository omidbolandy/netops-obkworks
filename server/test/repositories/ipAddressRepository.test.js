import assert from 'node:assert/strict'
import test from 'node:test'
import { createIpAddressRepository } from '../../src/repositories/ipAddressRepository.js'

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

test('lists IP Addresses with ownership-safe relationships, aggregation, and deterministic ordering', async () => {
  const { client, calls } = createClient([])
  const repository = createIpAddressRepository(client)

  assert.deepEqual(await repository.listIpAddresses(), [])
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /FROM ip_addresses AS ip_address/)
  assert.match(calls[0].text, /ip_address\.address/)
  assert.doesNotMatch(calls[0].text, /host\s*\(\s*ip_address\.address/i)
  assert.match(calls[0].text, /network_prefix\.site_id = ip_address\.site_id/)
  assert.match(calls[0].text, /network_prefix\.id = ip_address\.prefix_id/)
  assert.match(calls[0].text, /LEFT JOIN LATERAL/)
  assert.match(calls[0].text, /FROM interface_ip_assignments AS assignment/)
  assert.match(calls[0].text, /assignment\.site_id = ip_address\.site_id/)
  assert.match(calls[0].text, /assignment\.ip_address_id = ip_address\.id/)
  assert.match(calls[0].text, /network_interface\.site_id = assignment\.site_id/)
  assert.match(calls[0].text, /device\.site_id = network_interface\.site_id/)
  assert.match(calls[0].text, /jsonb_agg\([\s\S]*assignment\.released_at/)
  assert.match(calls[0].text, /ORDER BY assignment\.assigned_at ASC, assignment\.id ASC/)
  assert.match(calls[0].text, /ORDER BY site\.code ASC, ip_address\.address ASC, ip_address\.id ASC/)
  assert.deepEqual(calls[0].values, [])
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('finds an IP Address using a parameterized identifier', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createIpAddressRepository(client)

  assert.deepEqual(await repository.findIpAddressById(id), { id })
  assert.match(calls[0].text, /WHERE ip_address\.id = \$1/)
  assert.deepEqual(calls[0].values, [id])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})
