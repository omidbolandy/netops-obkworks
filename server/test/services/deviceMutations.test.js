import assert from 'node:assert/strict'
import test from 'node:test'
import { createDatabase } from '../../src/database/connection.js'
import { createDeviceService } from '../../src/services/deviceService.js'

const adminId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'
const siteId = '00000000-0000-4000-8000-000000000003'
const deviceTypeId = '00000000-0000-4000-8000-000000000004'
const deviceId = '00000000-0000-4000-8000-000000000005'
const createdDeviceId = '00000000-0000-4000-8000-000000000006'
const otherSiteId = '00000000-0000-4000-8000-000000000007'
const admin = Object.freeze({ userId: adminId, role: 'admin' })
const engineer = Object.freeze({ userId: adminId, role: 'network-engineer' })
const viewer = Object.freeze({ userId: adminId, role: 'viewer' })

function existingDevice(overrides = {}) {
  return {
    id: deviceId,
    site_id: siteId,
    device_type_id: deviceTypeId,
    name: 'Edge Router',
    hostname: 'edge-1.example.test',
    manufacturer: 'Example Networks',
    model: 'XR-1',
    serial_number: 'SN-1',
    status: 'active',
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  }
}

function createHarness({
  devices = [existingDevice()],
  sites = [{ id: siteId, is_active: true, code: 'HQ', display_name: 'Head Office' }],
  deviceTypes = [{ id: deviceTypeId, is_active: true, code: 'router', display_name: 'Router' }],
  failAuditAction = null,
  uniqueConstraint = 'uq_devices_site_name',
} = {}) {
  const state = {
    devices: structuredClone(devices),
    sites: structuredClone(sites),
    deviceTypes: structuredClone(deviceTypes),
    audits: [],
  }
  const calls = []
  let transactionSnapshot
  let transactionCount = 0

  function toReadRow(device) {
    const site = state.sites.find((item) => item.id === device.site_id)
    const deviceType = state.deviceTypes.find((item) => item.id === device.device_type_id)
    return {
      ...structuredClone(device),
      site_code: site?.code,
      site_display_name: site?.display_name,
      site_is_active: site?.is_active,
      device_type_code: deviceType?.code,
      device_type_display_name: deviceType?.display_name,
      device_type_is_active: deviceType?.is_active,
    }
  }

  const client = {
    async query(text, values = []) {
      calls.push({ text, values })
      if (text === 'BEGIN') {
        transactionCount += 1
        transactionSnapshot = structuredClone(state)
        return { rows: [] }
      }
      if (text === 'COMMIT') return { rows: [] }
      if (text === 'ROLLBACK') {
        Object.assign(state, transactionSnapshot)
        return { rows: [] }
      }
      if (text.startsWith('SET TRANSACTION')) return { rows: [] }
      if (text.includes('pg_advisory_xact_lock')) return { rows: [] }
      if (text.startsWith('SELECT id, is_active') && text.includes('FROM sites')) {
        const row = state.sites.find((item) => item.id === values[0])
        return { rows: row ? [structuredClone(row)] : [] }
      }
      if (text.startsWith('SELECT id, is_active') && text.includes('FROM device_types')) {
        const row = state.deviceTypes.find((item) => item.id === values[0])
        return { rows: row ? [structuredClone(row)] : [] }
      }
      if (text.startsWith('INSERT INTO devices')) {
        const [id, site_id, device_type_id, name, hostname, manufacturer, model, serial_number] = values
        if (state.devices.some((device) => device.site_id === site_id && device.name === name)) {
          throw Object.assign(new Error('private database constraint details'), {
            code: '23505',
            constraint: uniqueConstraint,
          })
        }
        const created = existingDevice({
          id,
          site_id,
          device_type_id,
          name,
          hostname,
          manufacturer,
          model,
          serial_number,
          status: 'active',
          created_at: new Date(),
          updated_at: new Date(),
        })
        state.devices.push(created)
        return { rows: [{ id }] }
      }
      if (text.startsWith('UPDATE devices AS device')) {
        const device = state.devices.find((item) => item.id === values.at(-1))
        if (!device) return { rows: [] }
        const assignments = text.match(/SET ([\s\S]*?), updated_at = CURRENT_TIMESTAMP/)[1]
        const updates = [...assignments.matchAll(/([a-z_]+) = \$(\d+)/g)]
        const columnToField = { serial_number: 'serial_number' }
        const nameUpdate = updates.find(([, column]) => column === 'name')
        const nextName = nameUpdate ? values[Number(nameUpdate[2]) - 1] : device.name
        if (
          nameUpdate
          && state.devices.some((item) =>
            item.id !== device.id && item.site_id === device.site_id && item.name === nextName)
        ) {
          throw Object.assign(new Error('private database constraint details'), {
            code: '23505',
            constraint: uniqueConstraint,
          })
        }
        let changed = false
        for (const [, column, position] of updates) {
          const field = columnToField[column] ?? column
          const value = values[Number(position) - 1]
          if (device[field] !== value) {
            device[field] = value
            changed = true
          }
        }
        if (!changed) return { rows: [] }
        device.updated_at = new Date()
        return { rows: [{ id: device.id }] }
      }
      if (text.startsWith('UPDATE devices')) {
        const [status, id] = values
        const device = state.devices.find((item) => item.id === id)
        if (!device || device.status === status) return { rows: [] }
        device.status = status
        device.updated_at = new Date()
        return { rows: [{ id }] }
      }
      if (text.includes('FROM devices AS device')) {
        const device = state.devices.find((item) => item.id === values[0])
        return { rows: device ? [toReadRow(device)] : [] }
      }
      if (text.startsWith('INSERT INTO public.audit_logs')) {
        const action = values[2]
        if (action === failAuditAction) throw new Error('simulated private Audit failure')
        state.audits.push({
          actorUserId: values[1],
          action,
          resourceType: values[3],
          resourceId: values[4],
          requestId: values[5],
          summary: values[6],
        })
        return { rows: [] }
      }
      throw new Error(`Unexpected fake query: ${text}`)
    },
    release() {},
  }

  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://not-used.invalid/database',
    createPool: () => ({
      async connect() { return client },
      async end() {},
    }),
  })
  const trustedActors = new Set([admin, engineer, viewer])
  const service = createDeviceService({
    integrityTransaction: database.withIntegrityTransaction,
    isTrustedActor: (context) => trustedActors.has(context),
    makeDeviceId: () => createdDeviceId,
  })

  return {
    calls,
    database,
    get transactionCount() { return transactionCount },
    service,
    state,
  }
}

const createInput = {
  siteId,
  deviceTypeId,
  name: '  Core Router  ',
}

test('Admin and Network Engineer can create with explicit active status and nullable metadata', async () => {
  for (const actor of [admin, engineer]) {
    const harness = createHarness({ devices: [] })
    const created = await harness.service.createDevice({
      ...createInput,
      hostname: null,
      manufacturer: '',
      model: 'Model X',
      serialNumber: null,
    }, actor, requestId)

    assert.equal(created.id, createdDeviceId)
    assert.equal(created.name, 'Core Router')
    assert.equal(created.hostname, null)
    assert.equal(created.manufacturer, '')
    assert.equal(created.model, 'Model X')
    assert.equal(created.serialNumber, null)
    assert.equal(created.status, 'active')
    assert.deepEqual(harness.state.audits, [{
      actorUserId: adminId,
      action: 'device.created',
      resourceType: 'device',
      resourceId: createdDeviceId,
      requestId,
      summary: 'Device created.',
    }])
    const insert = harness.calls.find(({ text }) => text.startsWith('INSERT INTO devices'))
    assert.match(insert.text, /status[\s\S]*'active'/)
    assert.deepEqual(harness.calls.slice(0, 3).map(({ text }) => text), [
      'BEGIN',
      'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
      'SELECT pg_advisory_xact_lock($1, $2)',
    ])
  }
})

test('Create rejects a Viewer and rejects missing, inactive, or unknown references', async () => {
  const viewerHarness = createHarness({ devices: [] })
  await assert.rejects(viewerHarness.service.createDevice(createInput, viewer), {
    code: 'FORBIDDEN',
    statusCode: 403,
  })
  assert.equal(viewerHarness.transactionCount, 0)

  for (const [options, expectedCode] of [
    [{ sites: [] }, 'DEVICE_SITE_NOT_FOUND'],
    [{ sites: [{ id: siteId, is_active: false }] }, 'DEVICE_SITE_INACTIVE'],
    [{ deviceTypes: [] }, 'DEVICE_TYPE_NOT_FOUND'],
    [{ deviceTypes: [{ id: deviceTypeId, is_active: false }] }, 'DEVICE_TYPE_INACTIVE'],
  ]) {
    const harness = createHarness({ devices: [], ...options })
    await assert.rejects(harness.service.createDevice(createInput, engineer), {
      code: expectedCode,
      statusCode: 422,
    })
    assert.equal(harness.state.devices.length, 0)
    assert.deepEqual(harness.state.audits, [])
  }
})

test('Create rejects server-managed, unknown, and malformed fields', async () => {
  const harness = createHarness()
  for (const input of [
    { ...createInput, status: 'inactive' },
    { ...createInput, id: deviceId },
    { ...createInput, createdAt: new Date() },
    { ...createInput, actorUserId: adminId },
    { ...createInput, hostname: 12 },
    { ...createInput, siteId: 'invalid' },
    { ...createInput, name: '   ' },
  ]) {
    await assert.rejects(harness.service.createDevice(input, admin), { statusCode: 422 })
  }
  assert.equal(harness.transactionCount, 0)
})

test('Admin and Network Engineer can update approved mutable fields and audit actual changes', async () => {
  for (const actor of [admin, engineer]) {
    const harness = createHarness()
    const updated = await harness.service.updateDevice(deviceId, {
      name: 'Core Router',
      hostname: null,
      manufacturer: 'New Manufacturer',
      model: 'Model 2',
      serialNumber: 'SN-2',
    }, actor, requestId)

    assert.equal(updated.name, 'Core Router')
    assert.equal(updated.hostname, null)
    assert.equal(updated.manufacturer, 'New Manufacturer')
    assert.equal(updated.model, 'Model 2')
    assert.equal(updated.serialNumber, 'SN-2')
    assert.equal(updated.site.id, siteId)
    assert.equal(updated.deviceType.id, deviceTypeId)
    assert.equal(updated.status, 'active')
    assert.deepEqual(harness.state.audits, [{
      actorUserId: adminId,
      action: 'device.updated',
      resourceType: 'device',
      resourceId: deviceId,
      requestId,
      summary: 'Device updated.',
    }])
  }
})

test('Update no-op returns current Device without an Audit event', async () => {
  const harness = createHarness()
  const current = await harness.service.updateDevice(deviceId, {
    name: 'Edge Router',
    hostname: 'edge-1.example.test',
  }, admin)

  assert.equal(current.name, 'Edge Router')
  assert.deepEqual(harness.state.audits, [])
})

test('Update preserves omitted fields while an explicit null clears the selected field', async () => {
  const harness = createHarness()
  const updated = await harness.service.updateDevice(deviceId, { hostname: null }, admin)

  assert.equal(updated.hostname, null)
  assert.equal(updated.manufacturer, 'Example Networks')
  assert.equal(updated.model, 'XR-1')
  assert.equal(updated.serialNumber, 'SN-1')
})

test('Device name is unique within a Site, reusable across Sites and after rename', async () => {
  const duplicateCreate = createHarness()
  await assert.rejects(
    duplicateCreate.service.createDevice({ ...createInput, name: 'Edge Router' }, admin),
    (error) => {
      assert.equal(error.statusCode, 409)
      assert.equal(error.code, 'DEVICE_NAME_CONFLICT')
      assert.equal(error.message, 'A Device with this name already exists at the selected Site.')
      assert.doesNotMatch(error.message, /private database|uq_devices/)
      return true
    },
  )

  const otherSiteCreate = createHarness({
    sites: [
      { id: siteId, is_active: true, code: 'HQ', display_name: 'Head Office' },
      { id: otherSiteId, is_active: true, code: 'BRANCH', display_name: 'Branch' },
    ],
    devices: [existingDevice({ site_id: otherSiteId, name: 'Core Router' })],
  })
  const sameNameElsewhere = await otherSiteCreate.service.createDevice(createInput, admin)
  assert.equal(sameNameElsewhere.name, 'Core Router')
  assert.equal(sameNameElsewhere.site.id, siteId)

  const caseVariant = createHarness()
  const differentlyCased = await caseVariant.service.createDevice({
    ...createInput,
    name: 'edge router',
  }, admin)
  assert.equal(differentlyCased.name, 'edge router')

  const duplicateUpdate = createHarness({
    devices: [
      existingDevice(),
      existingDevice({
        id: createdDeviceId,
        name: 'Core Router',
      }),
    ],
  })
  await assert.rejects(
    duplicateUpdate.service.updateDevice(deviceId, { name: 'Core Router' }, admin),
    { statusCode: 409, code: 'DEVICE_NAME_CONFLICT' },
  )

  const releasedName = createHarness()
  await releasedName.service.updateDevice(deviceId, { name: 'Core Router' }, admin)
  const reusedName = await releasedName.service.createDevice({
    ...createInput,
    name: 'Edge Router',
  }, admin)
  assert.equal(reusedName.name, 'Edge Router')
})

test('Device duplicate handling ignores unrelated PostgreSQL unique constraints', async () => {
  const harness = createHarness({
    devices: [existingDevice({ name: 'Core Router' })],
    uniqueConstraint: 'uq_unrelated_constraint',
  })
  await assert.rejects(
    harness.service.createDevice(createInput, admin),
    { statusCode: 500, code: 'DATABASE_OPERATION_FAILED' },
  )
})

test('Update rejects immutable, unknown, empty, and invalid fields and denies Viewer', async () => {
  const harness = createHarness()
  for (const input of [
    {},
    { siteId },
    { deviceTypeId },
    { status: 'inactive' },
    { id: deviceId },
    { updatedAt: new Date() },
    { actorUserId: adminId },
    { hostname: 42 },
    { name: ' ' },
  ]) {
    await assert.rejects(harness.service.updateDevice(deviceId, input, admin), { statusCode: 422 })
  }
  await assert.rejects(harness.service.updateDevice(deviceId, { name: 'Changed' }, viewer), {
    code: 'FORBIDDEN',
    statusCode: 403,
  })
  assert.equal(harness.transactionCount, 0)
})

test('Status authorization follows only the requested target status', async () => {
  const permitted = [
    [admin, 'active', 'active'],
    [admin, 'active', 'maintenance'],
    [admin, 'inactive', 'active'],
    [admin, 'active', 'inactive'],
    [engineer, 'active', 'maintenance'],
    [engineer, 'maintenance', 'active'],
    [engineer, 'inactive', 'active'],
    [admin, 'maintenance', 'inactive'],
  ]
  for (const [actor, initialStatus, targetStatus] of permitted) {
    const harness = createHarness({ devices: [existingDevice({ status: initialStatus })] })
    if (initialStatus === targetStatus) {
      const unchanged = await harness.service.changeDeviceStatus(
        deviceId,
        { status: targetStatus },
        actor,
        requestId,
      )
      assert.equal(unchanged.status, targetStatus)
      assert.deepEqual(harness.state.audits, [])
      continue
    }
    const updated = await harness.service.changeDeviceStatus(deviceId, { status: targetStatus }, actor, requestId)
    assert.equal(updated.status, targetStatus)
    assert.deepEqual(harness.state.audits, [{
      actorUserId: adminId,
      action: 'device.status_changed',
      resourceType: 'device',
      resourceId: deviceId,
      requestId,
      summary: 'Device status changed.',
    }])
  }

  for (const [actor, targetStatus] of [
    [engineer, 'inactive'],
    [viewer, 'active'],
    [viewer, 'maintenance'],
    [viewer, 'inactive'],
  ]) {
    const harness = createHarness()
    await assert.rejects(harness.service.changeDeviceStatus(deviceId, { status: targetStatus }, actor), {
      code: 'FORBIDDEN',
      statusCode: 403,
    })
    assert.equal(harness.transactionCount, 0)
  }
})

test('Status no-op emits no Audit event and invalid or client-claimed values are rejected', async () => {
  const harness = createHarness()
  const unchanged = await harness.service.changeDeviceStatus(deviceId, { status: 'active' }, engineer)
  assert.equal(unchanged.status, 'active')
  assert.deepEqual(harness.state.audits, [])

  for (const input of [
    { status: 'unknown' },
    { status: 'inactive', actorUserId: adminId },
    { status: 'inactive', requestId },
  ]) {
    await assert.rejects(harness.service.changeDeviceStatus(deviceId, input, admin), {
      statusCode: 422,
    })
  }
})

test('Update and status operations return not-found for unknown Device IDs', async () => {
  const harness = createHarness({ devices: [] })
  await assert.rejects(harness.service.updateDevice(deviceId, { name: 'Changed' }, admin), {
    code: 'DEVICE_NOT_FOUND',
    statusCode: 404,
  })
  await assert.rejects(harness.service.changeDeviceStatus(deviceId, { status: 'inactive' }, admin), {
    code: 'DEVICE_NOT_FOUND',
    statusCode: 404,
  })
})

test('Audit failure rolls back Create, Update, and status mutations', async () => {
  const createHarnessWithFailure = createHarness({ devices: [], failAuditAction: 'device.created' })
  await assert.rejects(createHarnessWithFailure.service.createDevice(createInput, admin), {
    code: 'DATABASE_OPERATION_FAILED',
  })
  assert.equal(createHarnessWithFailure.state.devices.length, 0)
  assert.deepEqual(createHarnessWithFailure.state.audits, [])

  const updateHarness = createHarness({ failAuditAction: 'device.updated' })
  await assert.rejects(updateHarness.service.updateDevice(deviceId, { name: 'Changed' }, admin), {
    code: 'DATABASE_OPERATION_FAILED',
  })
  assert.equal(updateHarness.state.devices[0].name, 'Edge Router')
  assert.deepEqual(updateHarness.state.audits, [])

  const statusHarness = createHarness({ failAuditAction: 'device.status_changed' })
  await assert.rejects(statusHarness.service.changeDeviceStatus(
    deviceId,
    { status: 'maintenance' },
    admin,
  ), { code: 'DATABASE_OPERATION_FAILED' })
  assert.equal(statusHarness.state.devices[0].status, 'active')
  assert.deepEqual(statusHarness.state.audits, [])
})
