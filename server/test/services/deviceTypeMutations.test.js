import assert from 'node:assert/strict'
import test from 'node:test'
import { createDatabase } from '../../src/database/connection.js'
import { createDeviceTypeService } from '../../src/services/deviceTypeService.js'

const adminId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'
const deviceTypeId = '00000000-0000-4000-8000-000000000003'
const createdDeviceTypeId = '00000000-0000-4000-8000-000000000004'
const admin = Object.freeze({ userId: adminId, role: 'admin' })
const engineer = Object.freeze({ userId: adminId, role: 'network-engineer' })
const viewer = Object.freeze({ userId: adminId, role: 'viewer' })

function existingDeviceType(overrides = {}) {
  return {
    id: deviceTypeId,
    code: 'router',
    display_name: 'Router',
    is_active: true,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  }
}

function createHarness({
  deviceTypes = [existingDeviceType()],
  failAuditAction = null,
} = {}) {
  const state = {
    deviceTypes: structuredClone(deviceTypes),
    audits: [],
  }
  const calls = []
  let transactionSnapshot
  let transactionCount = 0
  let releaseCount = 0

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
      if (text.startsWith('INSERT INTO device_types')) {
        const [id, code, displayName] = values
        if (state.deviceTypes.some((item) => item.code === code)) return { rows: [] }
        const created = existingDeviceType({
          id,
          code,
          display_name: displayName,
          created_at: new Date(),
          updated_at: new Date(),
        })
        state.deviceTypes.push(created)
        return { rows: [structuredClone(created)] }
      }
      if (text.startsWith('UPDATE device_types') && text.includes('SET display_name')) {
        const [displayName, id] = values
        const item = state.deviceTypes.find((entry) => entry.id === id)
        if (!item || item.display_name === displayName) return { rows: [] }
        item.display_name = displayName
        item.updated_at = new Date()
        return { rows: [structuredClone(item)] }
      }
      if (text.startsWith('UPDATE device_types') && text.includes('SET is_active = false')) {
        const [id] = values
        const item = state.deviceTypes.find((entry) => entry.id === id && entry.is_active)
        if (!item) return { rows: [] }
        item.is_active = false
        item.updated_at = new Date()
        return { rows: [structuredClone(item)] }
      }
      if (text.startsWith('SELECT') && text.includes('FROM device_types')) {
        const item = state.deviceTypes.find((entry) => entry.id === values[0])
        return { rows: item ? [structuredClone(item)] : [] }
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
    release() {
      releaseCount += 1
    },
  }

  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://not-used.invalid/database',
    createPool: () => ({
      async connect() { return client },
      async end() {},
    }),
  })
  const trustedActors = new Set([admin, engineer, viewer])
  const service = createDeviceTypeService({
    readOnlyTransaction: database.withReadOnlyTransaction,
    integrityTransaction: database.withIntegrityTransaction,
    isTrustedActor: (context) => trustedActors.has(context),
    makeDeviceTypeId: () => createdDeviceTypeId,
  })

  return {
    calls,
    database,
    get transactionCount() { return transactionCount },
    get releaseCount() { return releaseCount },
    service,
    state,
  }
}

test('creates a Device Type and writes the approved Audit event atomically', async () => {
  const harness = createHarness()
  const created = await harness.service.createDeviceType({
    code: 'switch',
    displayName: 'Switch',
  }, admin, requestId)

  assert.equal(created.id, createdDeviceTypeId)
  assert.equal(created.code, 'switch')
  assert.equal(created.displayName, 'Switch')
  assert.equal(created.isActive, true)
  assert.deepEqual(harness.state.audits, [{
    actorUserId: adminId,
    action: 'device_type.created',
    resourceType: 'device_type',
    resourceId: createdDeviceTypeId,
    requestId,
    summary: 'Device Type created.',
  }])
  assert.equal(harness.transactionCount, 1)
  assert.equal(harness.releaseCount, 1)
  assert.deepEqual(harness.calls.slice(0, 3).map(({ text }) => text), [
    'BEGIN',
    'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
    'SELECT pg_advisory_xact_lock($1, $2)',
  ])
})

test('updates display name only and audits a real change', async () => {
  const harness = createHarness()
  const updated = await harness.service.updateDeviceType(
    deviceTypeId,
    { displayName: 'Edge Router' },
    admin,
    requestId,
  )

  assert.equal(updated.displayName, 'Edge Router')
  assert.equal(updated.code, 'router')
  assert.equal(harness.state.audits[0].action, 'device_type.updated')
  assert.equal(harness.state.audits[0].resourceId, deviceTypeId)
  assert.equal(harness.state.audits[0].requestId, requestId)
  assert.equal(harness.calls.some(({ text }) => /\bDELETE\b/i.test(text)), false)
})

test('deactivates even a used Device Type without deleting or reactivating it', async () => {
  const harness = createHarness({
    deviceTypes: [existingDeviceType({ referenced_by_device: true })],
  })
  const deactivated = await harness.service.deactivateDeviceType(deviceTypeId, admin, requestId)

  assert.equal(deactivated.isActive, false)
  assert.equal(harness.state.deviceTypes.length, 1)
  assert.equal(harness.state.deviceTypes[0].referenced_by_device, true)
  assert.equal(harness.state.audits[0].action, 'device_type.deactivated')
  assert.equal(harness.state.audits[0].resourceType, 'device_type')
  assert.equal(harness.calls.some(({ text }) => /\bDELETE\b|\bTRUNCATE\b/i.test(text)), false)
})

test('does not emit Audit events for idempotent Update or Deactivate requests', async () => {
  const harness = createHarness({ deviceTypes: [existingDeviceType({ is_active: false })] })
  await harness.service.updateDeviceType(deviceTypeId, { displayName: 'Router' }, admin)
  await harness.service.deactivateDeviceType(deviceTypeId, admin)

  assert.deepEqual(harness.state.audits, [])
})

test('returns a safe conflict for duplicate codes without exposing database errors', async () => {
  const harness = createHarness()
  await assert.rejects(harness.service.createDeviceType({
    code: 'router',
    displayName: 'Duplicate Router',
  }, admin), (error) => {
    assert.equal(error.statusCode, 409)
    assert.equal(error.code, 'DEVICE_TYPE_CODE_CONFLICT')
    assert.doesNotMatch(error.message, /SQL|constraint|postgres/i)
    return true
  })
  assert.equal(harness.state.deviceTypes.length, 1)
  assert.deepEqual(harness.state.audits, [])
})

test('denies non-Admin and untrusted actors for all mutations before opening a transaction', async () => {
  const harness = createHarness()
  for (const actor of [engineer, viewer, { userId: adminId, role: 'admin' }, null]) {
    const expectedCode = actor === null || actor.role === 'admin'
      ? 'AUTHENTICATION_REQUIRED'
      : 'FORBIDDEN'
    await assert.rejects(
      harness.service.createDeviceType({ code: 'switch', displayName: 'Switch' }, actor),
      { code: expectedCode },
    )
    await assert.rejects(
      harness.service.updateDeviceType(deviceTypeId, { displayName: 'Switch' }, actor),
      { code: expectedCode },
    )
    await assert.rejects(
      harness.service.deactivateDeviceType(deviceTypeId, actor),
      { code: expectedCode },
    )
  }
  assert.equal(harness.transactionCount, 0)
})

test('rejects missing, invalid, immutable, and unknown fields and invalid UUIDs', async () => {
  const harness = createHarness()
  for (const input of [
    {},
    { code: '', displayName: 'Router' },
    { code: 'switch', displayName: ' ' },
    { code: 'switch', displayName: 'Switch', actorUserId: adminId },
    { code: 'switch', displayName: 'Switch', isActive: false },
  ]) {
    await assert.rejects(harness.service.createDeviceType(input, admin), {
      statusCode: 422,
    })
  }
  await assert.rejects(
    harness.service.updateDeviceType(deviceTypeId, { displayName: 'Switch', code: 'new-code' }, admin),
    { statusCode: 422 },
  )
  await assert.rejects(
    harness.service.updateDeviceType('not-a-uuid', { displayName: 'Switch' }, admin),
    { code: 'INVALID_DEVICE_TYPE_ID' },
  )
  await assert.rejects(
    harness.service.deactivateDeviceType('not-a-uuid', admin),
    { code: 'INVALID_DEVICE_TYPE_ID' },
  )
  assert.equal(harness.transactionCount, 0)
})

test('returns not-found for valid unknown Device Type IDs', async () => {
  const harness = createHarness()
  const unknownId = '00000000-0000-4000-8000-000000000099'
  await assert.rejects(
    harness.service.updateDeviceType(unknownId, { displayName: 'Switch' }, admin),
    { code: 'DEVICE_TYPE_NOT_FOUND', statusCode: 404 },
  )
  await assert.rejects(
    harness.service.deactivateDeviceType(unknownId, admin),
    { code: 'DEVICE_TYPE_NOT_FOUND', statusCode: 404 },
  )
})

test('rolls back Create, Update, and Deactivate if the corresponding Audit insert fails', async () => {
  for (const [action, mutate] of [
    ['device_type.created', (service) => service.createDeviceType({
      code: 'switch',
      displayName: 'Switch',
    }, admin)],
    ['device_type.updated', (service) => service.updateDeviceType(
      deviceTypeId,
      { displayName: 'Edge Router' },
      admin,
    )],
    ['device_type.deactivated', (service) => service.deactivateDeviceType(deviceTypeId, admin)],
  ]) {
    const original = [existingDeviceType()]
    const harness = createHarness({ deviceTypes: original, failAuditAction: action })
    await assert.rejects(mutate(harness.service), {
      code: 'DATABASE_OPERATION_FAILED',
      statusCode: 500,
    })
    assert.deepEqual(harness.state.deviceTypes, original)
    assert.deepEqual(harness.state.audits, [])
    assert.ok(harness.calls.some(({ text }) => text === 'ROLLBACK'))
  }
})
