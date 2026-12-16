import assert from 'node:assert/strict'
import test from 'node:test'
import { createConnectionService } from '../../src/services/connectionService.js'

const connectionId = '00000000-0000-4000-8000-000000000001'
const interfaceAId = '00000000-0000-4000-8000-000000000002'
const interfaceBId = '00000000-0000-4000-8000-000000000003'
const otherConnectionId = '00000000-0000-4000-8000-000000000004'
const actor = {
  userId: '00000000-0000-4000-8000-000000000005',
  role: 'network-engineer',
  trusted: true,
}
const createdAt = new Date('2026-01-01T00:00:00.000Z')
const endedAt = new Date('2026-02-01T00:00:00.000Z')

function makeInterface(id, {
  siteId = '00000000-0000-4000-8000-000000000010',
  siteActive = true,
  deviceId = '00000000-0000-4000-8000-000000000020',
  deviceStatus = 'active',
  administrativeStatus = 'enabled',
  operationalStatus = 'down',
} = {}) {
  return {
    id,
    site_id: siteId,
    site_code: `SITE-${siteId.slice(-2)}`,
    site_display_name: `Site ${siteId.slice(-2)}`,
    site_is_active: siteActive,
    device_id: deviceId,
    device_name: `device-${deviceId.slice(-2)}`,
    device_hostname: null,
    device_status: deviceStatus,
    name: `Ethernet-${id.slice(-2)}`,
    administrative_status: administrativeStatus,
    operational_status: operationalStatus,
    vlan_mode: null,
    mac_address: null,
    description: null,
  }
}

function makeConnection({
  id = connectionId,
  type = 'physical',
  description = 'Existing connection',
  verificationStatus = 'unverified',
  end = null,
} = {}) {
  return {
    id,
    connection_type: type,
    created_at: createdAt,
    ended_at: end,
    description,
    verification_status: verificationStatus,
  }
}

function createHarness({
  interfaces = [
    makeInterface(interfaceAId),
    makeInterface(interfaceBId, {
      siteId: '00000000-0000-4000-8000-000000000011',
      deviceId: '00000000-0000-4000-8000-000000000021',
    }),
  ],
  connections = [],
  endpoints = [],
  claims = [],
  failQuery,
  auditFailure = false,
  now = () => endedAt,
} = {}) {
  const state = {
    interfaces: new Map(interfaces.map((row) => [row.id, { ...row }])),
    connections: new Map(connections.map((row) => [row.id, { ...row }])),
    endpoints: endpoints.map((row) => ({ ...row })),
    claims: claims.map((row) => ({ ...row })),
  }
  const calls = []
  const audits = []
  let rollbackCount = 0

  function connectionDetail(id) {
    const connection = state.connections.get(id)
    if (!connection) return null
    const endpointRows = state.endpoints
      .filter((endpoint) => endpoint.connection_id === id)
      .sort((first, second) => first.endpoint_role.localeCompare(second.endpoint_role))
      .map((endpoint) => {
        const networkInterface = state.interfaces.get(endpoint.interface_id)
        const device = networkInterface && {
          id: networkInterface.device_id,
          name: networkInterface.device_name,
          hostname: networkInterface.device_hostname,
          status: networkInterface.device_status,
          site: {
            id: networkInterface.site_id,
            code: networkInterface.site_code,
            displayName: networkInterface.site_display_name,
          },
        }
        return {
          endpointRole: endpoint.endpoint_role,
          interface: networkInterface && {
            id: networkInterface.id,
            name: networkInterface.name,
            administrativeStatus: networkInterface.administrative_status,
            vlanMode: networkInterface.vlan_mode,
            macAddress: networkInterface.mac_address,
            description: networkInterface.description,
            device,
          },
        }
      })
    return {
      ...connection,
      endpoints: endpointRows,
    }
  }

  async function query(text, values = []) {
    calls.push({ text, values })
    if (failQuery?.(text, values)) {
      const error = new Error('injected database failure')
      error.code = 'XX000'
      throw error
    }

    if (/SELECT network_interface\.id,[\s\S]*FOR UPDATE OF (?:device, )?network_interface/.test(text)) {
      return {
        rows: values[0]
          .map((id) => state.interfaces.get(id))
          .filter(Boolean)
          .sort((first, second) => first.id.localeCompare(second.id)),
      }
    }
    if (/SELECT interface_id[\s\S]*FROM active_physical_connection_claims/.test(text)) {
      return {
        rows: state.claims
          .filter((claim) => values[0].includes(claim.interface_id))
          .map(({ interface_id }) => ({ interface_id })),
      }
    }
    if (/INSERT INTO connections/.test(text)) {
      const [id, description, verificationStatus = 'unverified'] = values
      state.connections.set(id, makeConnection({ id, description, verificationStatus }))
      return { rows: [{ id }] }
    }
    if (/INSERT INTO connection_endpoints/.test(text)) {
      const [connection_id, endpoint_role, interface_id] = values
      state.endpoints.push({ connection_id, endpoint_role, interface_id })
      return { rows: [{ connection_id }] }
    }
    if (/INSERT INTO active_physical_connection_claims/.test(text)) {
      const [connection_id, endpoint_role, interface_id] = values
      state.claims.push({ connection_id, endpoint_role, interface_id })
      return { rows: [{ connection_id }] }
    }
    if (/SELECT id, connection_type, created_at, ended_at, description, verification_status[\s\S]*FOR UPDATE/.test(text)) {
      const row = state.connections.get(values[0])
      return { rows: row ? [{ ...row }] : [] }
    }
    if (/SELECT endpoint_role, interface_id[\s\S]*FROM connection_endpoints/.test(text)) {
      return {
        rows: state.endpoints
          .filter((endpoint) => endpoint.connection_id === values[0])
          .sort((first, second) => first.interface_id.localeCompare(second.interface_id)),
      }
    }
    if (/UPDATE connections[\s\S]*SET description = \$2/.test(text)) {
      const connection = state.connections.get(values[0])
      if (connection && connection.description !== values[1]) {
        connection.description = values[1]
        return { rows: [{ id: connection.id }] }
      }
      return { rows: [] }
    }
    if (/UPDATE connections[\s\S]*SET verification_status = \$2/.test(text)) {
      const connection = state.connections.get(values[0])
      if (connection && connection.verification_status !== values[1]) {
        connection.verification_status = values[1]
        return { rows: [{ id: connection.id }] }
      }
      return { rows: [] }
    }
    if (/UPDATE connections[\s\S]*SET ended_at = clock_timestamp\(\)/.test(text)) {
      const connection = state.connections.get(values[0])
      if (connection?.connection_type === 'physical' && connection.ended_at === null) {
        connection.ended_at = now()
        return { rows: [{ id: connection.id }] }
      }
      return { rows: [] }
    }
    if (/DELETE FROM active_physical_connection_claims/.test(text)) {
      const removed = state.claims.filter((claim) => claim.connection_id === values[0])
      state.claims = state.claims.filter((claim) => claim.connection_id !== values[0])
      return { rows: removed.map(({ interface_id }) => ({ interface_id })) }
    }
    if (/SELECT\s+connection\.id,[\s\S]*LEFT JOIN LATERAL/.test(text)) {
      const row = connectionDetail(values[0])
      return { rows: row ? [row] : [] }
    }

    assert.fail(`Unexpected SQL in Connection service test: ${text}`)
  }

  const client = { query }
  const integrityTransaction = async (operation, options) => {
    const snapshot = structuredClone({
      interfaces: [...state.interfaces.entries()],
      connections: [...state.connections.entries()],
      endpoints: state.endpoints,
      claims: state.claims,
      auditLength: audits.length,
    })
    try {
      const result = await operation(client)
      if (options?.mapCommitError) {
        const mapped = options.mapCommitError(null)
        assert.equal(mapped, undefined)
      }
      return result
    } catch (error) {
      rollbackCount += 1
      state.interfaces = new Map(snapshot.interfaces)
      state.connections = new Map(snapshot.connections)
      state.endpoints = snapshot.endpoints
      state.claims = snapshot.claims
      audits.length = snapshot.auditLength
      throw error
    }
  }

  const service = createConnectionService({
    integrityTransaction,
    isTrustedActor: (auth) => auth?.trusted === true,
    makeConnectionId: () => otherConnectionId,
    now,
    writeAudit: async (_transaction, event) => {
      if (auditFailure) throw new Error('injected Audit failure')
      audits.push(event)
    },
    readOnlyTransaction: (operation) => operation(client),
  })
  return {
    service,
    state,
    calls,
    audits,
    get rollbackCount() { return rollbackCount },
  }
}

function endpointsFor(id = connectionId) {
  return [
    { connection_id: id, endpoint_role: 'A', interface_id: interfaceAId },
    { connection_id: id, endpoint_role: 'B', interface_id: interfaceBId },
  ]
}

test('creates a Physical Connection with A/B endpoints and claims, locking by sorted Interface ID', async () => {
  const harness = createHarness({
    interfaces: [
      makeInterface(interfaceAId, {
        deviceId: '00000000-0000-4000-8000-000000000020',
        administrativeStatus: 'disabled',
        operationalStatus: 'up',
      }),
      makeInterface(interfaceBId, {
        siteId: '00000000-0000-4000-8000-000000000011',
        deviceId: '00000000-0000-4000-8000-000000000021',
        deviceStatus: 'active',
        operationalStatus: 'down',
      }),
    ],
  })
  const connection = await harness.service.createConnection({
    interfaceAId: interfaceBId,
    interfaceBId: interfaceAId,
    description: null,
  }, actor)

  assert.equal(connection.id, otherConnectionId)
  assert.equal(connection.connectionType, 'physical')
  assert.equal(connection.verificationStatus, 'unverified')
  assert.deepEqual(connection.endpoints.map(({ endpointRole, interface: networkInterface }) => [
    endpointRole,
    networkInterface.id,
  ]), [
    ['A', interfaceBId],
    ['B', interfaceAId],
  ])
  assert.deepEqual(harness.calls[0].values, [[interfaceAId, interfaceBId]])
  assert.match(harness.calls[0].text, /ORDER BY network_interface\.id ASC[\s\S]*FOR UPDATE OF device, network_interface/)
  assert.equal(harness.state.connections.size, 1)
  assert.deepEqual(harness.state.endpoints.map(({ endpoint_role }) => endpoint_role), ['A', 'B'])
  assert.equal(harness.state.claims.length, 2)
  assert.deepEqual(harness.audits.map(({ type, resourceId }) => [type, resourceId]), [
    ['connection.created', otherConnectionId],
  ])
})

test('accepts verified status on creation and rejects unsupported status values', async () => {
  const verifiedHarness = createHarness()
  const created = await verifiedHarness.service.createConnection({
    interfaceAId,
    interfaceBId,
    description: null,
    verificationStatus: 'verified',
  }, actor)
  assert.equal(created.verificationStatus, 'verified')

  const unsupportedHarness = createHarness()
  await assert.rejects(unsupportedHarness.service.createConnection({
    interfaceAId,
    interfaceBId,
    description: null,
    verificationStatus: 'confirmed',
  }, actor), { code: 'INVALID_CONNECTION_VERIFICATION_STATUS', statusCode: 422 })
  assert.equal(unsupportedHarness.state.connections.size, 0)
})

test('allows two Interfaces on the same Device', async () => {
  const sameDeviceId = '00000000-0000-4000-8000-000000000020'
  const harness = createHarness({
    interfaces: [
      makeInterface(interfaceAId, { deviceId: sameDeviceId }),
      makeInterface(interfaceBId, { deviceId: sameDeviceId }),
    ],
  })

  const connection = await harness.service.createConnection({
    interfaceAId,
    interfaceBId,
  }, actor)

  assert.equal(connection.endpoints[0].interface.device.id, sameDeviceId)
  assert.equal(connection.endpoints[1].interface.device.id, sameDeviceId)
  assert.equal(harness.state.claims.length, 2)
})

test('rejects a shared parent Device in maintenance for both endpoints', async () => {
  const sameDeviceId = '00000000-0000-4000-8000-000000000020'
  const harness = createHarness({
    interfaces: [
      makeInterface(interfaceAId, { deviceId: sameDeviceId, deviceStatus: 'maintenance' }),
      makeInterface(interfaceBId, { deviceId: sameDeviceId, deviceStatus: 'maintenance' }),
    ],
  })

  await assert.rejects(harness.service.createConnection({
    interfaceAId,
    interfaceBId,
  }, actor), { code: 'DEVICE_MAINTENANCE', statusCode: 422 })
  assert.equal(harness.state.connections.size, 0)
  assert.equal(harness.state.endpoints.length, 0)
  assert.equal(harness.state.claims.length, 0)
  assert.equal(harness.audits.length, 0)
})

test('rejects same endpoint IDs before transaction and rejects active claims on either endpoint', async () => {
  const sameEndpointHarness = createHarness()
  await assert.rejects(sameEndpointHarness.service.createConnection({
    interfaceAId,
    interfaceBId: interfaceAId.toUpperCase(),
  }, actor), {
    code: 'CONNECTION_ENDPOINTS_MUST_DIFFER',
    statusCode: 422,
  })
  assert.equal(sameEndpointHarness.calls.length, 0)

  for (const claimedInterfaceId of [interfaceAId, interfaceBId]) {
    const harness = createHarness({
      claims: [{
        connection_id: connectionId,
        endpoint_role: 'A',
        interface_id: claimedInterfaceId,
      }],
    })
    await assert.rejects(harness.service.createConnection({
      interfaceAId,
      interfaceBId,
    }, actor), {
      code: 'INTERFACE_ALREADY_CONNECTED',
      statusCode: 409,
    })
    assert.equal(harness.state.connections.size, 0)
    assert.equal(harness.state.endpoints.length, 0)
    assert.equal(harness.audits.length, 0)
  }
})

test('rejects missing Interfaces, inactive Sites, and non-active Devices without creating records', async () => {
  const missingInterface = createHarness({ interfaces: [makeInterface(interfaceAId)] })
  await assert.rejects(missingInterface.service.createConnection({
    interfaceAId,
    interfaceBId,
  }, actor), { code: 'INTERFACE_NOT_FOUND', statusCode: 404 })

  for (const [options, expectedCode, expectedStatus] of [
    [{ siteActive: false }, 'SITE_INACTIVE', 409],
    [{ deviceStatus: 'inactive' }, 'DEVICE_INACTIVE', 422],
    [{ deviceStatus: 'maintenance' }, 'DEVICE_MAINTENANCE', 422],
    [{ deviceBStatus: 'maintenance' }, 'DEVICE_MAINTENANCE', 422],
    [{ deviceBStatus: 'inactive' }, 'DEVICE_INACTIVE', 422],
  ]) {
    const harness = createHarness({
      interfaces: [
        makeInterface(interfaceAId, options),
        makeInterface(interfaceBId, options.deviceBStatus
          ? { deviceStatus: options.deviceBStatus }
          : {}),
      ],
    })
    await assert.rejects(harness.service.createConnection({
      interfaceAId,
      interfaceBId,
    }, actor), { code: expectedCode, statusCode: expectedStatus })
    assert.equal(harness.state.connections.size, 0)
    assert.equal(harness.state.endpoints.length, 0)
    assert.equal(harness.state.claims.length, 0)
    assert.equal(harness.audits.length, 0)
  }
})

test('rolls back Connection and endpoint/claim rows when insertion or Audit fails', async () => {
  for (const failQuery of [
    (text) => /INSERT INTO connection_endpoints/.test(text),
    (text) => /INSERT INTO active_physical_connection_claims/.test(text),
  ]) {
    const harness = createHarness({ failQuery })
    await assert.rejects(harness.service.createConnection({
      interfaceAId,
      interfaceBId,
    }, actor), { code: 'DATABASE_OPERATION_FAILED' })
    assert.equal(harness.rollbackCount, 1)
    assert.equal(harness.state.connections.size, 0)
    assert.equal(harness.state.endpoints.length, 0)
    assert.equal(harness.state.claims.length, 0)
    assert.equal(harness.audits.length, 0)
  }

  const auditFailure = createHarness({ auditFailure: true })
  await assert.rejects(auditFailure.service.createConnection({
    interfaceAId,
    interfaceBId,
  }, actor), /injected Audit failure/)
  assert.equal(auditFailure.rollbackCount, 1)
  assert.equal(auditFailure.state.connections.size, 0)
  assert.equal(auditFailure.state.endpoints.length, 0)
  assert.equal(auditFailure.state.claims.length, 0)
})

test('updates active and historical Physical Connection descriptions, including null', async () => {
  for (const existing of [
    makeConnection({ description: 'Active description' }),
    makeConnection({ description: 'Historical description', end: endedAt }),
  ]) {
    const harness = createHarness({
      connections: [existing],
      endpoints: endpointsFor(),
    })
    const result = await harness.service.updateConnection(connectionId, {
      description: null,
    }, actor)
    assert.equal(result.description, null)
    assert.equal(harness.state.connections.get(connectionId).description, null)
    assert.deepEqual(harness.audits.map(({ type }) => type), ['connection.updated'])
  }
})

test('updates verification status with the existing authorized audit workflow', async () => {
  const harness = createHarness({
    connections: [makeConnection({ verificationStatus: 'unverified' })],
    endpoints: endpointsFor(),
  })
  const result = await harness.service.updateConnection(connectionId, {
    verificationStatus: 'verified',
  }, actor)
  assert.equal(result.verificationStatus, 'verified')
  assert.equal(harness.state.connections.get(connectionId).verification_status, 'verified')
  assert.deepEqual(harness.audits.map(({ type }) => type), ['connection.updated'])

  await assert.rejects(harness.service.updateConnection(connectionId, {
    verificationStatus: 'confirmed',
  }, actor), { code: 'INVALID_CONNECTION_VERIFICATION_STATUS', statusCode: 422 })
})

test('no-op description Update performs no mutation or Audit and Viewer Update is denied', async () => {
  const harness = createHarness({
    connections: [makeConnection({ description: 'unchanged' })],
    endpoints: endpointsFor(),
  })
  await harness.service.updateConnection(connectionId, { description: 'unchanged' }, actor)
  assert.equal(harness.calls.some(({ text }) => /UPDATE connections/.test(text)), false)
  assert.deepEqual(harness.audits, [])

  await assert.rejects(harness.service.updateConnection(connectionId, {
    description: 'forbidden',
  }, { ...actor, role: 'viewer' }), { code: 'FORBIDDEN', statusCode: 403 })
  assert.equal(harness.calls.some(({ text }) => /UPDATE connections/.test(text)), false)
})

test('rejects immutable fields and Logical Connection Update', async () => {
  const harness = createHarness({
    connections: [makeConnection()],
    endpoints: endpointsFor(),
  })
  await assert.rejects(harness.service.updateConnection(connectionId, {
    description: 'updated',
    connectionType: 'logical',
  }, actor), { code: 'INVALID_CONNECTION_INPUT', statusCode: 422 })
  assert.equal(harness.calls.length, 0)

  const logical = createHarness({
    connections: [makeConnection({ type: 'logical' })],
  })
  await assert.rejects(logical.service.updateConnection(connectionId, {
    description: 'updated',
  }, actor), { code: 'LOGICAL_CONNECTION_READ_ONLY', statusCode: 409 })
  assert.equal(logical.calls.some(({ text }) => /UPDATE connections/.test(text)), false)
})

test('Audit failure rolls back description Update', async () => {
  const harness = createHarness({
    connections: [makeConnection()],
    endpoints: endpointsFor(),
    auditFailure: true,
  })
  await assert.rejects(harness.service.updateConnection(connectionId, {
    description: 'changed',
  }, actor), /injected Audit failure/)
  assert.equal(harness.rollbackCount, 1)
  assert.equal(harness.state.connections.get(connectionId).description, 'Existing connection')
})

test('Ends Physical Connection despite inactive Site/Device and disabled Interfaces', async () => {
  const harness = createHarness({
    interfaces: [
      makeInterface(interfaceAId, {
        siteActive: false,
        deviceStatus: 'inactive',
        administrativeStatus: 'disabled',
      }),
      makeInterface(interfaceBId, {
        siteId: '00000000-0000-4000-8000-000000000011',
        deviceId: '00000000-0000-4000-8000-000000000021',
        siteActive: false,
        deviceStatus: 'inactive',
        administrativeStatus: 'disabled',
      }),
    ],
    connections: [makeConnection()],
    endpoints: endpointsFor(),
    claims: [
      { connection_id: connectionId, endpoint_role: 'A', interface_id: interfaceAId },
      { connection_id: connectionId, endpoint_role: 'B', interface_id: interfaceBId },
    ],
    now: () => endedAt,
  })

  const result = await harness.service.endConnection(connectionId, actor)
  assert.equal(result.endedAt, endedAt)
  assert.equal(harness.state.connections.get(connectionId).ended_at, endedAt)
  assert.equal(harness.state.claims.length, 0)
  assert.deepEqual(harness.state.endpoints, endpointsFor())
  assert.deepEqual(harness.audits.map(({ type }) => type), ['connection.ended'])
  const connectionLockIndex = harness.calls.findIndex(({ text }) =>
    /FROM connections[\s\S]*FOR UPDATE/.test(text))
  const endpointFetchIndex = harness.calls.findIndex(({ text }) =>
    /FROM connection_endpoints/.test(text))
  const interfaceLockIndex = harness.calls.findIndex(({ text }) =>
    /FOR UPDATE OF network_interface/.test(text))
  const endIndex = harness.calls.findIndex(({ text }) => /SET ended_at/.test(text))
  const claimsIndex = harness.calls.findIndex(({ text }) => /DELETE FROM active_physical_connection_claims/.test(text))
  assert.ok(connectionLockIndex < endpointFetchIndex)
  assert.ok(endpointFetchIndex < interfaceLockIndex)
  assert.ok(interfaceLockIndex < endIndex)
  assert.ok(endIndex < claimsIndex)
})

test('repeated End returns stable conflict without changing timestamp or adding Audit', async () => {
  const firstHarness = createHarness({
    connections: [makeConnection()],
    endpoints: endpointsFor(),
    claims: [
      { connection_id: connectionId, endpoint_role: 'A', interface_id: interfaceAId },
      { connection_id: connectionId, endpoint_role: 'B', interface_id: interfaceBId },
    ],
    now: () => endedAt,
  })
  await firstHarness.service.endConnection(connectionId, actor)
  const endTime = firstHarness.state.connections.get(connectionId).ended_at
  const auditsBeforeRepeat = firstHarness.audits.length

  await assert.rejects(firstHarness.service.endConnection(connectionId, actor), {
    code: 'CONNECTION_ALREADY_ENDED',
    statusCode: 409,
  })
  assert.equal(firstHarness.state.connections.get(connectionId).ended_at.getTime(), endTime.getTime())
  assert.equal(firstHarness.audits.length, auditsBeforeRepeat)
})

test('Logical Connection End and Viewer End are rejected without mutation', async () => {
  const logical = createHarness({
    connections: [makeConnection({ type: 'logical' })],
  })
  await assert.rejects(logical.service.endConnection(connectionId, actor), {
    code: 'LOGICAL_CONNECTION_READ_ONLY',
    statusCode: 409,
  })
  assert.equal(logical.calls.some(({ text }) => /SET ended_at/.test(text)), false)

  const viewer = createHarness({
    connections: [makeConnection()],
    endpoints: endpointsFor(),
  })
  await assert.rejects(viewer.service.endConnection(connectionId, {
    ...actor,
    role: 'viewer',
  }), { code: 'FORBIDDEN', statusCode: 403 })
  assert.equal(viewer.calls.length, 0)
})

test('Audit failure rolls back End timestamp and both Active Claim removals', async () => {
  const harness = createHarness({
    connections: [makeConnection()],
    endpoints: endpointsFor(),
    claims: [
      { connection_id: connectionId, endpoint_role: 'A', interface_id: interfaceAId },
      { connection_id: connectionId, endpoint_role: 'B', interface_id: interfaceBId },
    ],
    auditFailure: true,
  })
  await assert.rejects(harness.service.endConnection(connectionId, actor), /injected Audit failure/)
  assert.equal(harness.rollbackCount, 1)
  assert.equal(harness.state.connections.get(connectionId).ended_at, null)
  assert.equal(harness.state.claims.length, 2)
})
