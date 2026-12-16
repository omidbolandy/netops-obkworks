import assert from 'node:assert/strict'
import test from 'node:test'
import { createDatabase } from '../../src/database/connection.js'
import { createVlanService } from '../../src/services/vlanService.js'

const vlanId = '00000000-0000-4000-8000-000000000001'
const existingVlanId = '00000000-0000-4000-8000-000000000009'
const siteId = '00000000-0000-4000-8000-000000000002'
const secondSiteId = '00000000-0000-4000-8000-000000000003'
const actor = { userId: '00000000-0000-4000-8000-000000000004', role: 'admin' }
const timestamp = new Date('2026-01-01T00:00:00Z')

function site(id = siteId, isActive = true) {
  return {
    id,
    code: id === siteId ? 'OFFICE' : 'BRANCH',
    display_name: id === siteId ? 'Office' : 'Branch',
    is_active: isActive,
  }
}

function vlan(overrides = {}) {
  return {
    id: vlanId,
    site_id: siteId,
    site_code: 'OFFICE',
    site_display_name: 'Office',
    site_is_active: true,
    vlan_number: 120,
    name: 'Production',
    description: 'Application network',
    created_at: timestamp,
    updated_at: timestamp,
    memberships: [],
    ...overrides,
  }
}

function createHarness({
  sites = [site(), site(secondSiteId)],
  vlans = [],
  auditFailure = false,
  insertError = null,
} = {}) {
  const calls = []
  const state = {
    sites: structuredClone(sites),
    vlans: structuredClone(vlans),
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
      if (text === 'COMMIT') return { rows: [] }
      if (text.startsWith('SET TRANSACTION')) return { rows: [] }
      if (text.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [] }
      if (/SELECT id, is_active\s+FROM sites/.test(text)) {
        return { rows: state.sites.filter(({ id }) => id === values[0]) }
      }
      if (/SELECT id\s+FROM vlans\s+WHERE id = \$1\s+FOR UPDATE/.test(text)) {
        return { rows: state.vlans.some(({ id }) => id === values[0]) ? [{ id: values[0] }] : [] }
      }
      if (text.startsWith('INSERT INTO vlans')) {
        if (insertError) throw insertError
        const [id, site_id, vlan_number, name, description] = values
        if (state.vlans.some((record) =>
          record.site_id === site_id && record.vlan_number === vlan_number)) {
          return { rows: [] }
        }
        const owningSite = state.sites.find(({ id: currentId }) => currentId === site_id)
        state.vlans.push(vlan({
          id,
          site_id,
          site_code: owningSite.code,
          site_display_name: owningSite.display_name,
          site_is_active: owningSite.is_active,
          vlan_number,
          name,
          description,
        }))
        return { rows: [{ id }] }
      }
      if (text.startsWith('UPDATE vlans')) {
        const assignments = [...text.matchAll(/([a-z_]+) = \$(\d+)/g)]
        const id = values[values.length - 1]
        const record = state.vlans.find(({ id: currentId }) => currentId === id)
        if (!record) return { rows: [] }
        const changed = assignments.some(([, column, parameter]) =>
          record[column] !== values[Number(parameter) - 1])
        if (!changed) return { rows: [] }
        for (const [, column, parameter] of assignments) {
          record[column] = values[Number(parameter) - 1]
        }
        record.updated_at = new Date('2026-01-02T00:00:00Z')
        return { rows: [{ id }] }
      }
      if (text.includes('FROM vlans AS vlan')) {
        const matches = text.includes('WHERE vlan.id = $1')
          ? state.vlans.filter(({ id }) => id === values[0])
          : state.vlans
        return { rows: matches.map((record) => ({ ...record })) }
      }
      if (text.startsWith('INSERT INTO audit_logs')) {
        state.audits.push(values)
        if (auditFailure) throw new Error('test Audit insertion failure')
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
  const service = createVlanService({
    readOnlyTransaction: database.withReadOnlyTransaction,
    integrityTransaction: database.withIntegrityTransaction,
    writeAudit: async (transaction, event) => {
      await transaction.query(
        'INSERT INTO audit_logs (action, resource_type, resource_id, request_id) VALUES ($1, $2, $3, $4)',
        [event.type, 'vlan', event.resourceId, event.requestId ?? null],
      )
    },
    isTrustedActor: (context) => Boolean(context?.userId),
    makeVlanId: () => vlanId,
  })
  return { calls, service, state }
}

function createInput(overrides = {}) {
  return {
    siteId,
    vlanNumber: 120,
    name: ' Production ',
    ...overrides,
  }
}

test('creates a VLAN with trimmed name, optional description, mapped Audit, and ordered locks', async () => {
  for (const role of ['admin', 'network-engineer']) {
    const { calls, service, state } = createHarness()
    const result = await service.createVlan(createInput({ description: null }), {
      ...actor,
      role,
    })

    assert.equal(result.name, 'Production')
    assert.equal(result.site.id, siteId)
    assert.equal(result.vlanNumber, 120)
    assert.equal(result.description, null)
    assert.deepEqual(state.audits, [['vlan.created', 'vlan', vlanId, null]])
    const advisoryLockIndex = calls.findIndex(({ text }) => text.includes('pg_advisory_xact_lock'))
    const siteLockIndex = calls.findIndex(({ text }) => /SELECT id, is_active\s+FROM sites/.test(text))
    const insertIndex = calls.findIndex(({ text }) => text.startsWith('INSERT INTO vlans'))
    const auditIndex = calls.findIndex(({ text }) => text.startsWith('INSERT INTO audit_logs'))
    assert.ok(advisoryLockIndex < siteLockIndex)
    assert.ok(siteLockIndex < insertIndex)
    assert.ok(insertIndex < auditIndex)
  }
})

test('rejects Viewer and untrusted Service callers for Create and Update', async () => {
  const context = createHarness()
  await assert.rejects(context.service.createVlan(createInput(), { ...actor, role: 'viewer' }), {
    statusCode: 403,
  })
  await assert.rejects(context.service.updateVlan(vlanId, { name: 'Changed' }, {
    ...actor,
    role: 'viewer',
  }), { statusCode: 403 })
  await assert.rejects(context.service.createVlan(createInput(), null), { statusCode: 401 })
})

test('permits Network Engineer to Update VLANs', async () => {
  const { service, state } = createHarness({ vlans: [vlan()] })
  const result = await service.updateVlan(vlanId, { name: 'Updated' }, {
    ...actor,
    role: 'network-engineer',
  })
  assert.equal(result.name, 'Updated')
  assert.equal(state.audits.length, 1)
})

test('validates Create references, range, name, description, and unknown fields', async () => {
  const invalidCases = [
    [{ vlanNumber: 120, name: 'Production' }, 'INVALID_VLAN_SITE_ID'],
    [{ siteId: 'bad', vlanNumber: 120, name: 'Production' }, 'INVALID_VLAN_SITE_ID'],
    [{ siteId, name: 'Production' }, 'INVALID_VLAN_NUMBER'],
    [{ siteId, vlanNumber: 0, name: 'Production' }, 'INVALID_VLAN_NUMBER'],
    [{ siteId, vlanNumber: 4095, name: 'Production' }, 'INVALID_VLAN_NUMBER'],
    [{ siteId, vlanNumber: 1.5, name: 'Production' }, 'INVALID_VLAN_NUMBER'],
    [{ siteId, vlanNumber: 120 }, 'INVALID_VLAN_NAME'],
    [{ siteId, vlanNumber: 120, name: '   ' }, 'INVALID_VLAN_NAME'],
    [{ siteId, vlanNumber: 120, name: 'Production', description: 1 }, 'INVALID_VLAN_DESCRIPTION'],
    [{ ...createInput(), id: vlanId }, 'INVALID_VLAN_INPUT'],
    [{ ...createInput(), requestId: vlanId }, 'INVALID_VLAN_INPUT'],
  ]
  for (const [input, code] of invalidCases) {
    const { service } = createHarness()
    await assert.rejects(service.createVlan(input, actor), { code })
  }
})

test('rejects missing and inactive Sites; same VLAN number remains allowed at another Site', async () => {
  const missing = createHarness()
  await assert.rejects(
    missing.service.createVlan(createInput({ siteId: '00000000-0000-4000-8000-000000000099' }), actor),
    { code: 'VLAN_SITE_NOT_FOUND', statusCode: 422 },
  )

  const inactive = createHarness({ sites: [site(siteId, false)] })
  await assert.rejects(inactive.service.createVlan(createInput(), actor), {
    code: 'SITE_INACTIVE',
    statusCode: 409,
  })

  const crossSite = createHarness({
    vlans: [vlan({ id: existingVlanId })],
  })
  const result = await crossSite.service.createVlan(
    createInput({ siteId: secondSiteId }),
    actor,
  )
  assert.equal(result.site.id, secondSiteId)
  assert.equal(result.vlanNumber, 120)
  assert.equal(crossSite.state.vlans.length, 2)
})

test('maps duplicate VLAN number only within its Site to the approved 409', async () => {
  const duplicate = createHarness({ vlans: [vlan()] })
  await assert.rejects(duplicate.service.createVlan(createInput(), actor), {
    code: 'VLAN_NUMBER_ALREADY_EXISTS',
    statusCode: 409,
  })
  assert.equal(duplicate.state.vlans.length, 1)
  assert.deepEqual(duplicate.state.audits, [])

  const unrelatedUniqueError = Object.assign(new Error('private database details'), {
    code: '23505',
    constraint: 'some_other_unique_constraint',
  })
  const unrelated = createHarness({ insertError: unrelatedUniqueError })
  await assert.rejects(unrelated.service.createVlan(createInput(), actor), {
    code: 'DATABASE_OPERATION_FAILED',
    statusCode: 500,
  })
})

test('updates name and description with PATCH null/omission behavior; inactive Site is allowed', async () => {
  const initial = vlan({
    site_is_active: false,
    description: 'Original description',
  })
  const { service, state, calls } = createHarness({
    sites: [site(siteId, false)],
    vlans: [initial],
  })

  const renamed = await service.updateVlan(vlanId, { name: '  Renamed  ' }, actor)
  assert.equal(renamed.name, 'Renamed')
  assert.equal(renamed.description, 'Original description')
  assert.equal(state.audits.length, 1)
  assert.deepEqual(state.audits[0], ['vlan.updated', 'vlan', vlanId, null])
  const lockIndex = calls.findIndex(({ text }) => text.includes('pg_advisory_xact_lock'))
  const rowLockIndex = calls.findIndex(({ text }) => /SELECT id\s+FROM vlans/.test(text))
  const updateIndex = calls.findIndex(({ text }) => text.startsWith('UPDATE vlans'))
  const auditIndex = calls.findIndex(({ text }) => text.startsWith('INSERT INTO audit_logs'))
  assert.ok(lockIndex < rowLockIndex)
  assert.ok(rowLockIndex < updateIndex)
  assert.ok(updateIndex < auditIndex)

  const cleared = await service.updateVlan(vlanId, { description: null }, actor)
  assert.equal(cleared.description, null)
})

test('rejects immutable Update fields and invalid or missing VLAN IDs', async () => {
  for (const input of [
    {},
    { siteId },
    { vlanNumber: 121 },
    { id: vlanId },
    { updatedAt: timestamp },
    { name: ' ' },
    { name: 7 },
    { description: 5 },
  ]) {
    const { service } = createHarness({ vlans: [vlan()] })
    await assert.rejects(service.updateVlan(vlanId, input, actor), {
      statusCode: 422,
    })
  }

  const { service } = createHarness()
  await assert.rejects(service.updateVlan('invalid', { name: 'Changed' }, actor), {
    code: 'INVALID_VLAN_ID',
    statusCode: 422,
  })
  await assert.rejects(service.updateVlan(vlanId, { name: 'Changed' }, actor), {
    code: 'VLAN_NOT_FOUND',
    statusCode: 404,
  })
})

test('returns no-op Update without changing timestamp or writing Audit', async () => {
  const originalUpdatedAt = new Date('2026-01-01T00:00:00Z')
  const { service, state } = createHarness({
    vlans: [vlan({ updated_at: originalUpdatedAt })],
  })
  const result = await service.updateVlan(vlanId, { name: ' Production ' }, actor)
  assert.equal(result.name, 'Production')
  assert.equal(state.vlans[0].updated_at.getTime(), originalUpdatedAt.getTime())
  assert.deepEqual(state.audits, [])
})

test('Audit failure rolls back VLAN Create and Update mutations', async () => {
  const createContext = createHarness({ auditFailure: true })
  await assert.rejects(createContext.service.createVlan(createInput(), actor), {
    code: 'DATABASE_OPERATION_FAILED',
  })
  assert.deepEqual(createContext.state.vlans, [])
  assert.deepEqual(createContext.state.audits, [])

  const updateContext = createHarness({
    vlans: [vlan()],
    auditFailure: true,
  })
  await assert.rejects(updateContext.service.updateVlan(vlanId, { name: 'Changed' }, actor), {
    code: 'DATABASE_OPERATION_FAILED',
  })
  assert.equal(updateContext.state.vlans[0].name, 'Production')
  assert.deepEqual(updateContext.state.audits, [])
})

test('preserves existing VLAN reads and their Site/Membership response fields', async () => {
  const { service } = createHarness({ vlans: [vlan()] })
  const result = await service.getVlan(vlanId)
  assert.equal(result.id, vlanId)
  assert.equal(result.site.id, siteId)
  assert.equal(result.vlanNumber, 120)
  assert.deepEqual(result.memberships, [])
})
