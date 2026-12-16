import assert from 'node:assert/strict'
import test from 'node:test'
import { createConnectionService } from '../../src/services/connectionService.js'

const connectionId = '00000000-0000-4000-8000-000000000001'
const interfaceAId = '00000000-0000-4000-8000-000000000002'
const interfaceBId = '00000000-0000-4000-8000-000000000003'
const deviceId = '00000000-0000-4000-8000-000000000004'
const siteId = '00000000-0000-4000-8000-000000000005'

function endpoint(endpointRole, id) {
  return {
    endpointRole,
    interface: {
      id,
      name: `Ethernet-${endpointRole}`,
      administrativeStatus: 'enabled',
      vlanMode: null,
      macAddress: null,
      description: null,
      device: {
        id: deviceId,
        name: 'edge-switch',
        hostname: null,
        status: 'active',
        site: {
          id: siteId,
          code: 'HEAD-OFFICE',
          displayName: 'Head Office',
        },
      },
    },
  }
}

function physicalConnection(id = connectionId, endpoints = [
  endpoint('B', interfaceBId),
  endpoint('A', interfaceAId),
]) {
  return {
    id,
    connection_type: 'physical',
    created_at: new Date('2026-01-01T00:00:00Z'),
    ended_at: null,
    description: 'Fiber uplink',
    verification_status: 'unverified',
    endpoints,
    secret: 'must not escape',
  }
}

test('lists safe physical Connection endpoints with related ownership summaries', async () => {
  let transactionCount = 0
  const service = createConnectionService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({
        async query() { return { rows: [physicalConnection()] } },
      })
    },
  })

  const result = await service.listConnections()
  assert.equal(transactionCount, 1)
  assert.equal(result.length, 1)
  assert.deepEqual(result[0].endpoints.map(({ endpointRole }) => endpointRole), ['A', 'B'])
  assert.equal(result[0].endpoints[0].interface.id, interfaceAId)
  assert.equal(result[0].endpoints[0].interface.device.id, deviceId)
  assert.equal(result[0].endpoints[0].interface.device.site.id, siteId)
  assert.deepEqual(Object.keys(result[0]), [
    'id',
    'connectionType',
    'createdAt',
    'endedAt',
    'description',
    'verificationStatus',
    'endpoints',
  ])
  assert.equal(Object.hasOwn(result[0], 'secret'), false)
})

test('returns Connection detail and supports logical Connections with no endpoints', async () => {
  const service = createConnectionService({
    readOnlyTransaction: (operation) => operation({
      async query() {
        return {
          rows: [{
            id: connectionId,
            connection_type: 'logical',
            created_at: new Date('2026-01-01T00:00:00Z'),
            ended_at: new Date('2026-01-02T00:00:00Z'),
            description: null,
            verification_status: 'unverified',
            endpoints: [],
          }],
        }
      },
    }),
  })

  assert.deepEqual(await service.getConnection(connectionId), {
    id: connectionId,
    connectionType: 'logical',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    endedAt: new Date('2026-01-02T00:00:00Z'),
    description: null,
    verificationStatus: 'unverified',
    endpoints: [],
  })
})

test('rejects invalid IDs before database access and reports unknown valid IDs', async () => {
  let transactionCount = 0
  const service = createConnectionService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [] } } })
    },
  })

  await assert.rejects(service.getConnection('not-a-uuid'), {
    code: 'INVALID_CONNECTION_ID',
    statusCode: 422,
  })
  assert.equal(transactionCount, 0)
  await assert.rejects(service.getConnection(connectionId), {
    code: 'CONNECTION_NOT_FOUND',
    statusCode: 404,
  })
  assert.equal(transactionCount, 1)
})

test('rejects incomplete or inconsistent endpoint and lifecycle relationships', async () => {
  const invalidRows = [
    physicalConnection(connectionId, [endpoint('A', interfaceAId)]),
    physicalConnection(connectionId, [
      endpoint('A', interfaceAId),
      endpoint('A', interfaceBId),
    ]),
    physicalConnection(connectionId, [
      endpoint('A', interfaceAId),
      endpoint('B', interfaceAId),
    ]),
    physicalConnection(connectionId, [
      endpoint('A', interfaceAId),
      { endpointRole: 'B', interface: null },
    ]),
    physicalConnection(connectionId, [
      endpoint('A', interfaceAId),
      {
        endpointRole: 'B',
        interface: {
          ...endpoint('B', interfaceBId).interface,
          device: null,
        },
      },
    ]),
    physicalConnection(connectionId, [
      endpoint('A', interfaceAId),
      {
        endpointRole: 'B',
        interface: {
          ...endpoint('B', interfaceBId).interface,
          device: {
            ...endpoint('B', interfaceBId).interface.device,
            site: null,
          },
        },
      },
    ]),
    {
      ...physicalConnection(),
      connection_type: 'logical',
    },
    {
      ...physicalConnection(),
      connection_type: 'unknown',
    },
  ]

  for (const invalidRow of invalidRows) {
    const service = createConnectionService({
      readOnlyTransaction: (operation) => operation({
        async query() { return { rows: [invalidRow] } },
      }),
    })
    await assert.rejects(service.listConnections(), {
      code: 'CONNECTION_INTEGRITY_ERROR',
      statusCode: 500,
    })
  }
})

test('forwards only sanitized database errors', async () => {
  const service = createConnectionService({
    readOnlyTransaction: (operation) => operation({
      async query() { throw new Error('private database details') },
    }),
  })

  await assert.rejects(service.getConnection(connectionId), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /private database details/)
    return true
  })
})
