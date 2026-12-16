import assert from 'node:assert/strict'
import test from 'node:test'
import { createTopologyRepository } from '../../src/repositories/topologyRepository.js'

function createClient(rowsByCall = []) {
  const calls = []
  let callIndex = 0
  return {
    calls,
    client: {
      async query(text, values) {
        calls.push({ text, values })
        const rows = rowsByCall[callIndex++] ?? []
        return { rows }
      },
    },
  }
}

test('topology repository lists limited graph fields and active physical connections', async () => {
  const { client, calls } = createClient([[], [], [], []])
  const repository = createTopologyRepository(client)

  const result = await repository.listTopology()
  assert.deepEqual(result, { sites: [], devices: [], interfaces: [], edgeRows: [] })
  assert.equal(calls.length, 4)

  const edgeCall = calls[3]
  assert.match(edgeCall.text, /connection\.connection_type = 'physical'/)
  assert.match(edgeCall.text, /connection\.ended_at IS NULL/)
  assert.doesNotMatch(edgeCall.text, /\blogical\b/i)
  assert.match(edgeCall.text, /endpoint\.endpoint_role/)
  assert.match(edgeCall.text, /connection\.verification_status/)
  assert.match(edgeCall.text, /JOIN connection_endpoints AS endpoint/)
  assert.match(edgeCall.text, /JOIN interfaces AS network_interface/)
  assert.match(edgeCall.text, /JOIN devices AS device/)
  assert.match(edgeCall.text, /JOIN sites AS site/)
  assert.deepEqual(edgeCall.values, [])

  assert.match(calls[0].text, /FROM sites AS site/)
  assert.match(calls[1].text, /FROM devices AS device/)
  assert.match(calls[2].text, /FROM interfaces AS network_interface/)
})

test('topology repository applies cross-site physical filtering and returns both endpoint rows', async () => {
  const siteId = '00000000-0000-4000-8000-000000000002'
  const { client, calls } = createClient([[], [], [], []])
  const repository = createTopologyRepository(client)

  await repository.listTopology(siteId)
  const edgeCall = calls[3]
  assert.match(edgeCall.text, /EXISTS \(/)
  assert.match(edgeCall.text, /selected_interface\.site_id = \$1/)
  assert.match(edgeCall.text, /selected_endpoint\.connection_id = connection\.id/)
  assert.deepEqual(edgeCall.values, [siteId])
})
