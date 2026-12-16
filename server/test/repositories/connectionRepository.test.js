import assert from 'node:assert/strict'
import test from 'node:test'
import { createConnectionRepository } from '../../src/repositories/connectionRepository.js'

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

test('lists Connections and aggregates endpoint rows without duplicating Connections', async () => {
  const { client, calls } = createClient([])
  const repository = createConnectionRepository(client)

  assert.deepEqual(await repository.listConnections(), [])
  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /FROM connections AS connection/)
  assert.match(calls[0].text, /LEFT JOIN LATERAL/)
  assert.match(calls[0].text, /jsonb_agg\([\s\S]*endpoint\.endpoint_role/)
  assert.match(calls[0].text, /ORDER BY endpoint\.endpoint_role ASC/)
  assert.match(calls[0].text, /ORDER BY connection\.created_at ASC, connection\.id ASC/)
  assert.match(calls[0].text, /ON device\.site_id = network_interface\.site_id/)
  assert.match(calls[0].text, /AND device\.id = network_interface\.device_id/)
  assert.match(calls[0].text, /ON site\.id = network_interface\.site_id/)
  assert.deepEqual(calls[0].values, [])
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('finds a Connection using a parameterized identifier', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id }])
  const repository = createConnectionRepository(client)

  assert.deepEqual(await repository.findConnectionById(id), { id })
  assert.match(calls[0].text, /WHERE connection\.id = \$1/)
  assert.deepEqual(calls[0].values, [id])
  assert.doesNotMatch(calls[0].text, new RegExp(id))
  assert.doesNotMatch(calls[0].text, /\b(?:INSERT|UPDATE|DELETE|TRUNCATE)\b/i)
})

test('Create locks endpoint Devices and Interfaces in ascending Interface ID order', async () => {
  const interfaceIds = [
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002',
  ]
  const { client, calls } = createClient([])
  const repository = createConnectionRepository(client)

  assert.deepEqual(await repository.findInterfacesForCreate(interfaceIds), [])
  assert.match(calls[0].text, /network_interface\.id = ANY\(\$1::uuid\[\]\)/)
  assert.match(calls[0].text, /JOIN devices/)
  assert.match(calls[0].text, /JOIN sites/)
  assert.match(calls[0].text, /ORDER BY network_interface\.id ASC[\s\S]*FOR UPDATE OF device, network_interface/)
  assert.deepEqual(calls[0].values, [interfaceIds])

  await repository.findInterfacesForUpdate(interfaceIds)
  assert.match(calls[1].text, /ORDER BY network_interface\.id ASC[\s\S]*FOR UPDATE OF network_interface/)
})

test('creates only the Physical Connection, endpoint, and active-claim records requested', async () => {
  const connectionId = '00000000-0000-4000-8000-000000000001'
  const interfaceId = '00000000-0000-4000-8000-000000000002'
  const { client, calls } = createClient([{ id: connectionId }])
  const repository = createConnectionRepository(client)

  await repository.createPhysicalConnection({ id: connectionId, description: null, verificationStatus: 'unverified' })
  await repository.createConnectionEndpoint({
    connectionId,
    endpointRole: 'A',
    interfaceId,
  })
  await repository.createActiveClaim({
    connectionId,
    endpointRole: 'A',
    interfaceId,
  })

  assert.match(calls[0].text, /INSERT INTO connections \(id, connection_type, ended_at, description, verification_status\)/)
  assert.match(calls[0].text, /'physical', NULL/)
  assert.deepEqual(calls[0].values, [connectionId, null, 'unverified'])
  assert.match(calls[1].text, /INSERT INTO connection_endpoints/)
  assert.deepEqual(calls[1].values, [connectionId, 'A', interfaceId])
  assert.match(calls[2].text, /INSERT INTO active_physical_connection_claims/)
  assert.deepEqual(calls[2].values, [connectionId, 'A', interfaceId])
})

test('locks Connection updates and End preserves endpoint rows while removing only claims', async () => {
  const connectionId = '00000000-0000-4000-8000-000000000001'
  const { client, calls } = createClient([{ id: connectionId }])
  const repository = createConnectionRepository(client)

  await repository.findConnectionForUpdate(connectionId)
  await repository.updateConnectionDescription(connectionId, null)
  await repository.updateConnectionVerificationStatus(connectionId, 'verified')
  await repository.endConnection(connectionId)
  await repository.deleteActiveClaims(connectionId)

  assert.match(calls[0].text, /FROM connections[\s\S]*FOR UPDATE/)
  assert.match(calls[1].text, /SET description = \$2/)
  assert.match(calls[1].text, /description IS DISTINCT FROM \$2/)
  assert.deepEqual(calls[1].values, [connectionId, null])
  assert.match(calls[2].text, /SET verification_status = \$2/)
  assert.deepEqual(calls[2].values, [connectionId, 'verified'])
  assert.match(calls[3].text, /SET ended_at = clock_timestamp\(\)/)
  assert.match(calls[3].text, /connection_type = 'physical'[\s\S]*ended_at IS NULL/)
  assert.match(calls[4].text, /DELETE FROM active_physical_connection_claims/)
  assert.doesNotMatch(calls[4].text, /DELETE FROM connection_endpoints|DELETE FROM connections/)
})
