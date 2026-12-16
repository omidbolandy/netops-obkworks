import assert from 'node:assert/strict'
import test from 'node:test'
import { createDatabase } from '../../src/database/connection.js'
import { errorMiddleware } from '../../src/middlewares/errorMiddleware.js'
import { createInterfaceService } from '../../src/services/interfaceService.js'

const interfaceId = '00000000-0000-4000-8000-000000000001'
const siteId = '00000000-0000-4000-8000-000000000002'
const deviceId = '00000000-0000-4000-8000-000000000003'
const otherDeviceId = '00000000-0000-4000-8000-000000000005'
const createdInterfaceId = '00000000-0000-4000-8000-000000000006'
const actor = { userId: '00000000-0000-4000-8000-000000000004', role: 'admin' }

function createHarness({
  device = { id: deviceId, site_id: siteId, status: 'active', site_is_active: true },
  existingInterface = null,
  otherInterfaces = [],
  commitError = null,
  auditFailure = false,
  uniqueConstraint = 'uq_interfaces_device_name',
  makeInterfaceId = () => interfaceId,
} = {}) {
  const calls = []
  const state = {
    device,
    interface: existingInterface && { ...existingInterface },
    otherInterfaces: structuredClone(otherInterfaces),
    audits: [],
  }
  let transactionSnapshot
  const client = {
    async query(text, values) {
      calls.push({ text, values })
      if (text === 'BEGIN') {
        transactionSnapshot = structuredClone(state)
        return { rows: [] }
      }
      if (text === 'ROLLBACK') {
        Object.assign(state, transactionSnapshot)
        return { rows: [] }
      }
      if (text === 'COMMIT') {
        if (commitError) throw commitError
        return { rows: [] }
      }
      if (text.startsWith('SELECT pg_advisory_xact_lock')) {
        return { rows: [] }
      }
      if (text.startsWith('SET TRANSACTION')) {
        return { rows: [] }
      }
      if (/SELECT device\.id, device\.site_id, device\.status, site\.is_active AS site_is_active/.test(text)) {
        return { rows: state.device?.id === values[0] ? [state.device] : [] }
      }
      if (text.startsWith('INSERT INTO interfaces')) {
        const [id, derivedSiteId, selectedDeviceId, name, vlanMode, macAddress, description] = values
        const duplicate = [
          state.interface,
          ...state.otherInterfaces,
        ].some((item) => item?.device_id === selectedDeviceId && item.name === name)
        if (duplicate) {
          throw Object.assign(new Error('private database constraint details'), {
            code: '23505',
            constraint: uniqueConstraint,
          })
        }
        state.interface = {
          id,
          site_id: derivedSiteId,
          device_id: selectedDeviceId,
          site_code: 'OFFICE',
          site_display_name: 'Office',
          device_name: 'router-1',
          device_hostname: null,
          device_status: state.device.status,
          name,
          administrative_status: 'enabled',
          vlan_mode: vlanMode,
          mac_address: macAddress,
          description,
          created_at: new Date('2026-01-01T00:00:00Z'),
          updated_at: new Date('2026-01-01T00:00:00Z'),
        }
        return { rows: [{ id }] }
      }
      if (text.startsWith('UPDATE interfaces AS network_interface')) {
        const assignmentText = text.match(/SET ([\s\S]*?), updated_at = CURRENT_TIMESTAMP/)[1]
        const assignments = [...assignmentText.matchAll(/([a-z_]+) = \$(\d+)/g)]
        const targetId = values[values.length - 1]
        if (!state.interface || state.interface.id !== targetId) return { rows: [] }
        const nameAssignment = assignments.find(([, column]) => column === 'name')
        const nextName = nameAssignment
          ? values[Number(nameAssignment[2]) - 1]
          : state.interface.name
        if (
          nameAssignment
          && [
            state.interface,
            ...state.otherInterfaces,
          ].some((item) =>
            item.id !== targetId
            && item.device_id === state.interface.device_id
            && item.name === nextName)
        ) {
          throw Object.assign(new Error('private database constraint details'), {
            code: '23505',
            constraint: uniqueConstraint,
          })
        }
        const changed = assignments.some(([_, column, parameter]) =>
          state.interface[column] !== values[Number(parameter) - 1])
        if (!changed) return { rows: [] }
        for (const [_, column, parameter] of assignments) {
          state.interface[column] = values[Number(parameter) - 1]
        }
        state.interface.updated_at = new Date('2026-01-02T00:00:00Z')
        return { rows: [{ id: targetId }] }
      }
      if (text.includes('FROM interfaces AS network_interface')) {
        return {
          rows: state.interface?.id === values[0] ? [state.interface] : [],
        }
      }
      if (text.startsWith('INSERT INTO audit_events')) {
        state.audits.push(values)
        if (auditFailure) throw new Error('test Audit write failure')
        return { rows: [] }
      }
      throw new Error(`Unexpected test query: ${text}`)
    },
    release() {
      calls.push({ text: 'release' })
    },
  }
  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://test.invalid/db',
    createPool: () => ({
      async connect() { return client },
      async end() {},
    }),
    onDatabaseError: () => {},
  })
  const service = createInterfaceService({
    integrityTransaction: database.withIntegrityTransaction,
    writeAudit: async (transaction, event) => {
      assert.equal(transaction.query instanceof Function, true)
      await transaction.query(
        'INSERT INTO audit_events (event_type, actor_user_id, resource_type, resource_id, request_id, summary) VALUES ($1, $2, $3, $4, $5, $6)',
        [
          event.type,
          event.actorUserId,
          'interface',
          event.resourceId,
          event.requestId ?? null,
          'Interface mutation',
        ],
      )
    },
    isTrustedActor: (context) => Boolean(context?.userId),
    makeInterfaceId,
  })
  return { calls, service, state }
}

function existingInterface(overrides = {}) {
  return {
    id: interfaceId,
    site_id: siteId,
    device_id: deviceId,
    site_code: 'OFFICE',
    site_display_name: 'Office',
    device_name: 'router-1',
    device_hostname: null,
    device_status: 'active',
    name: 'Ethernet1',
    administrative_status: 'enabled',
    vlan_mode: 'access',
    mac_address: '00:11:22:33:44:55',
    description: 'Uplink',
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  }
}

test('creates an Interface with Device-derived Site, server-managed status, and mapped Audit', async () => {
  const { service, state, calls } = createHarness()
  const result = await service.createInterface({
    deviceId,
    name: 'Ethernet1',
    vlanMode: 'trunk',
    macAddress: '0011.2233.4455',
    description: null,
  }, actor)

  assert.equal(result.siteId, siteId)
  assert.equal(result.administrativeStatus, 'enabled')
  assert.equal(result.vlanMode, 'trunk')
  assert.equal(result.macAddress, '0011.2233.4455')
  assert.equal(state.interface.site_id, siteId)
  assert.equal(state.interface.administrative_status, 'enabled')
  assert.deepEqual(state.audits[0], [
    'interface.created',
    actor.userId,
    'interface',
    interfaceId,
    null,
    'Interface mutation',
  ])
  assert.ok(calls.findIndex(({ text }) => text.includes('pg_advisory_xact_lock'))
    < calls.findIndex(({ text }) => /FOR UPDATE OF device, site/.test(text)))
  assert.ok(calls.findIndex(({ text }) => /FOR UPDATE OF device, site/.test(text))
    < calls.findIndex(({ text }) => text.startsWith('INSERT INTO interfaces')))
  assert.ok(calls.findIndex(({ text }) => text.startsWith('INSERT INTO interfaces'))
    < calls.findIndex(({ text }) => text.startsWith('INSERT INTO audit_events')))
  assert.deepEqual(calls.map(({ text }) => text).slice(-2), ['COMMIT', 'release'])
})

test('rejects missing or non-active Devices without mutation or Audit', async () => {
  for (const device of [
    null,
    { id: deviceId, site_id: siteId, status: 'inactive', site_is_active: true },
    { id: deviceId, site_id: siteId, status: 'maintenance', site_is_active: true },
  ]) {
    const { service, state } = createHarness({ device })
    await assert.rejects(service.createInterface({ deviceId, name: 'Ethernet1' }, actor), {
      statusCode: 422,
    })
    assert.equal(state.interface, null)
    assert.deepEqual(state.audits, [])
  }
})

test('rejects an active Device on an inactive Site without mutation or Audit', async () => {
  const { service, state, calls } = createHarness({
    device: { id: deviceId, site_id: siteId, status: 'active', site_is_active: false },
  })

  await assert.rejects(
    service.createInterface({ deviceId, name: 'Ethernet1' }, actor),
    {
      statusCode: 422,
      code: 'INTERFACE_SITE_INACTIVE',
      message: 'The selected Site is inactive.',
    },
  )
  assert.equal(state.interface, null)
  assert.deepEqual(state.audits, [])
  assert.equal(calls.some(({ text }) => text.startsWith('INSERT INTO interfaces')), false)
  assert.ok(calls.some(({ text }) => /FOR UPDATE OF device, site/.test(text)))
})

test('validates Create fields, rejects server-managed fields, and accepts nullable fields', async () => {
  const invalidCases = [
    [{ name: 'Ethernet1' }, 'INVALID_INTERFACE_DEVICE_ID'],
    [{ deviceId, name: ' ' }, 'INVALID_INTERFACE_NAME'],
    [{ deviceId, name: 'Ethernet1', siteId }, 'INVALID_INTERFACE_INPUT'],
    [{ deviceId, name: 'Ethernet1', administrativeStatus: 'disabled' }, 'INVALID_INTERFACE_INPUT'],
    [{ deviceId, name: 'Ethernet1', vlanMode: 'routed' }, 'INVALID_INTERFACE_VLAN_MODE'],
    [{ deviceId, name: 'Ethernet1', macAddress: 'not-a-mac' }, 'INVALID_INTERFACE_MAC_ADDRESS'],
    [{ deviceId, name: 'Ethernet1', description: 123 }, 'INVALID_INTERFACE_DESCRIPTION'],
  ]
  for (const [input, code] of invalidCases) {
    const { service } = createHarness()
    await assert.rejects(service.createInterface(input, actor), { code })
  }

  const { service, state } = createHarness()
  await service.createInterface({
    deviceId,
    name: '  Ethernet1  ',
    vlanMode: null,
    macAddress: null,
    description: null,
  }, actor)
  assert.equal(state.interface.name, 'Ethernet1')
  assert.equal(state.interface.vlan_mode, null)
  assert.equal(state.interface.mac_address, null)
  assert.equal(state.interface.description, null)
})

test('Create and Update require an authorized inventory writer in the Service', async () => {
  for (const role of ['admin', 'network-engineer']) {
    const { service } = createHarness()
    assert.equal(
      (await service.createInterface({ deviceId, name: 'Ethernet1' }, {
        ...actor,
        role,
      })).administrativeStatus,
      'enabled',
    )
    const updateHarness = createHarness({ existingInterface: existingInterface() })
    assert.equal(
      (await updateHarness.service.updateInterface(interfaceId, { name: 'Ethernet2' }, {
        ...actor,
        role,
      })).name,
      'Ethernet2',
    )
  }
  const { service } = createHarness()
  await assert.rejects(service.createInterface({ deviceId, name: 'Ethernet1' }, {
    ...actor,
    role: 'viewer',
  }), { statusCode: 403 })
  await assert.rejects(service.updateInterface(interfaceId, { name: 'Ethernet2' }, {
    ...actor,
    role: 'viewer',
  }), { statusCode: 403 })
  await assert.rejects(service.createInterface({ deviceId, name: 'Ethernet1' }, null), {
    statusCode: 401,
  })
})

test('updates mutable fields, preserves ownership, and audits actual changes only', async () => {
  const { service, state } = createHarness({
    existingInterface: existingInterface(),
  })
  const result = await service.updateInterface(interfaceId, {
    name: 'Ethernet2',
    administrativeStatus: 'disabled',
    vlanMode: 'trunk',
    macAddress: null,
    description: null,
  }, actor)

  assert.equal(result.siteId, siteId)
  assert.equal(result.device.id, deviceId)
  assert.equal(result.name, 'Ethernet2')
  assert.equal(result.administrativeStatus, 'disabled')
  assert.equal(result.vlanMode, 'trunk')
  assert.equal(result.macAddress, null)
  assert.equal(result.description, null)
  assert.equal(state.audits.length, 1)
  assert.equal(state.audits[0][0], 'interface.updated')
  assert.equal(state.audits[0][2], 'interface')
  assert.equal(state.audits[0][3], interfaceId)
  assert.equal(state.audits[0][4], null)
})

test('Interface name is unique within a Device, reusable across Devices and after rename', async () => {
  const duplicateCreate = createHarness({
    otherInterfaces: [existingInterface()],
  })
  await assert.rejects(
    duplicateCreate.service.createInterface({ deviceId, name: 'Ethernet1' }, actor),
    (error) => {
      assert.equal(error.statusCode, 409)
      assert.equal(error.code, 'INTERFACE_NAME_CONFLICT')
      assert.equal(error.message, 'An Interface with this name already exists on the selected Device.')
      assert.doesNotMatch(error.message, /private database|uq_interfaces/)
      return true
    },
  )

  const otherDeviceCreate = createHarness({
    otherInterfaces: [existingInterface({ device_id: otherDeviceId })],
  })
  const sameNameElsewhere = await otherDeviceCreate.service.createInterface({
    deviceId,
    name: 'Ethernet1',
  }, actor)
  assert.equal(sameNameElsewhere.name, 'Ethernet1')
  assert.equal(sameNameElsewhere.device.id, deviceId)

  const caseVariant = createHarness({
    existingInterface: existingInterface(),
  })
  const differentlyCased = await caseVariant.service.createInterface({
    deviceId,
    name: 'ethernet1',
  }, actor)
  assert.equal(differentlyCased.name, 'ethernet1')

  const duplicateUpdate = createHarness({
    existingInterface: existingInterface(),
    otherInterfaces: [existingInterface({
      id: createdInterfaceId,
      name: 'Ethernet2',
    })],
  })
  await assert.rejects(
    duplicateUpdate.service.updateInterface(interfaceId, { name: 'Ethernet2' }, actor),
    { statusCode: 409, code: 'INTERFACE_NAME_CONFLICT' },
  )

  const releasedName = createHarness({
    existingInterface: existingInterface(),
    makeInterfaceId: () => createdInterfaceId,
  })
  await releasedName.service.updateInterface(interfaceId, { name: 'Ethernet2' }, actor)
  const reusedName = await releasedName.service.createInterface({ deviceId, name: 'Ethernet1' }, actor)
  assert.equal(reusedName.id, createdInterfaceId)
  assert.equal(reusedName.name, 'Ethernet1')
})

test('Interface duplicate handling ignores unrelated PostgreSQL unique constraints', async () => {
  const harness = createHarness({
    otherInterfaces: [existingInterface()],
    uniqueConstraint: 'uq_unrelated_constraint',
  })
  await assert.rejects(
    harness.service.createInterface({ deviceId, name: 'Ethernet1' }, actor),
    { statusCode: 500, code: 'DATABASE_OPERATION_FAILED' },
  )
})

test('rejects ownership, server-managed, invalid status, VLAN, and MAC updates', async () => {
  const invalidCases = [
    [{ deviceId }, 'INVALID_INTERFACE_INPUT'],
    [{ siteId }, 'INVALID_INTERFACE_INPUT'],
    [{ id: interfaceId }, 'INVALID_INTERFACE_INPUT'],
    [{ operationalStatus: 'up' }, 'INVALID_INTERFACE_INPUT'],
    [{ updatedAt: '2026-01-01' }, 'INVALID_INTERFACE_INPUT'],
    [{ administrativeStatus: 'maintenance' }, 'INVALID_INTERFACE_ADMINISTRATIVE_STATUS'],
    [{ vlanMode: 'access-vlan' }, 'INVALID_INTERFACE_VLAN_MODE'],
    [{ macAddress: 'zz:11:22:33:44:55' }, 'INVALID_INTERFACE_MAC_ADDRESS'],
    [{ description: 42 }, 'INVALID_INTERFACE_DESCRIPTION'],
    [{}, 'INVALID_INTERFACE_INPUT'],
  ]
  for (const [input, code] of invalidCases) {
    const { service } = createHarness({ existingInterface: existingInterface() })
    await assert.rejects(service.updateInterface(interfaceId, input, actor), { code })
  }
})

test('preserves omitted fields, applies explicit null, and emits no Audit for a no-op', async () => {
  const originalUpdatedAt = new Date('2026-01-01T00:00:00Z')
  const { service, state } = createHarness({
    existingInterface: existingInterface({ updated_at: originalUpdatedAt }),
  })
  await service.updateInterface(interfaceId, { name: 'Ethernet1' }, actor)
  assert.equal(state.audits.length, 0)
  assert.equal(state.interface.updated_at, originalUpdatedAt)

  await service.updateInterface(interfaceId, { macAddress: null, description: null }, actor)
  assert.equal(state.interface.mac_address, null)
  assert.equal(state.interface.description, null)
  assert.equal(state.audits.length, 1)

  await service.updateInterface(interfaceId, { macAddress: null, description: null }, actor)
  assert.equal(state.audits.length, 1)
})

test('rolls back Create and Update when Audit insertion fails', async () => {
  const createContext = createHarness({ auditFailure: true })
  await assert.rejects(
    createContext.service.createInterface({ deviceId, name: 'Ethernet1' }, actor),
    { code: 'DATABASE_OPERATION_FAILED' },
  )
  assert.equal(createContext.state.interface, null)
  assert.deepEqual(createContext.state.audits, [])

  const updateContext = createHarness({
    existingInterface: existingInterface(),
    auditFailure: true,
  })
  await assert.rejects(
    updateContext.service.updateInterface(interfaceId, { name: 'Ethernet2' }, actor),
    { code: 'DATABASE_OPERATION_FAILED' },
  )
  assert.equal(updateContext.state.interface.name, 'Ethernet1')
  assert.deepEqual(updateContext.state.audits, [])
})

test('maps only the recognized deferred VLAN commit conflict to sanitized HTTP 409', async () => {
  const conflict = Object.assign(new Error('private constraint details'), {
    code: '23514',
    constraint: 'ck_interface_vlan_mode_membership_compatibility',
  })
  const { service, state } = createHarness({
    existingInterface: existingInterface(),
    commitError: conflict,
  })
  let responseStatus
  let responseBody
  await assert.rejects(
    service.updateInterface(interfaceId, { vlanMode: 'access' }, actor),
    (error) => {
      const request = { method: 'PATCH', path: `/api/v1/interfaces/${interfaceId}` }
      const response = {
        headersSent: false,
        status(status) {
          responseStatus = status
          return this
        },
        json(body) {
          responseBody = body
          return this
        },
      }
      errorMiddleware(error, request, response, () => {})
      assert.equal(responseStatus, 409)
      assert.equal(responseBody.error.code, 'INTERFACE_VLAN_MEMBERSHIP_CONFLICT')
      assert.doesNotMatch(JSON.stringify(responseBody), /private constraint details|ck_interface/)
      return true
    },
  )
  assert.equal(state.interface.vlan_mode, 'access')
  assert.deepEqual(state.audits, [])

  const unknownConstraint = Object.assign(new Error('private'), {
    code: '23514',
    constraint: 'some_other_constraint',
  })
  const unknown = createHarness({
    existingInterface: existingInterface(),
    commitError: unknownConstraint,
  })
  await assert.rejects(
    unknown.service.updateInterface(interfaceId, { vlanMode: 'trunk' }, actor),
    { code: 'DATABASE_UNAVAILABLE', statusCode: 503 },
  )
})

test('preserves legacy Interface reads through the unchanged read methods', async () => {
  const readRow = existingInterface()
  const service = createInterfaceService({
    readOnlyTransaction: (operation) => operation({
      async query() { return { rows: [readRow] } },
    }),
  })
  assert.equal((await service.getInterface(interfaceId)).device.id, deviceId)
  assert.equal((await service.listInterfaces()).length, 1)
})
