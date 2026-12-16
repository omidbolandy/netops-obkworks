import assert from 'node:assert/strict'
import test from 'node:test'
import { createInterfaceVlanMembershipController } from '../../src/controllers/interfaceVlanMembershipController.js'
import { createDatabase } from '../../src/database/connection.js'
import { errorMiddleware } from '../../src/middlewares/errorMiddleware.js'
import { createInterfaceVlanMembershipService } from '../../src/services/interfaceVlanMembershipService.js'

const membershipId = '00000000-0000-4000-8000-000000000001'
const interfaceId = '00000000-0000-4000-8000-000000000002'
const vlanId = '00000000-0000-4000-8000-000000000003'
const siteId = '00000000-0000-4000-8000-000000000004'
const deviceId = '00000000-0000-4000-8000-000000000005'
const actor = { userId: '00000000-0000-4000-8000-000000000006', role: 'admin' }
const requestId = '00000000-0000-4000-8000-000000000007'
const timestamp = new Date('2026-01-01T00:00:00Z')

function makeInterface(overrides = {}) {
  return {
    id: interfaceId,
    site_id: siteId,
    vlan_mode: 'trunk',
    site_is_active: true,
    device_status: 'active',
    interface_name: 'Ethernet1',
    device_id: deviceId,
    device_name: 'switch-1',
    device_hostname: 'switch-1.example',
    ...overrides,
  }
}

function makeMembership(overrides = {}) {
  return {
    id: membershipId,
    site_id: siteId,
    interface_id: interfaceId,
    vlan_id: vlanId,
    membership_mode: 'tagged',
    created_at: timestamp,
    ...overrides,
  }
}

function createHarness({
  interfaceRecord = makeInterface(),
  vlanRecords = [{ id: vlanId, site_id: siteId, vlan_number: 120, name: 'Production' }],
  memberships = [],
  auditFailure = false,
  commitError = null,
  mutationError = null,
} = {}) {
  const calls = []
  const state = {
    interfaceRecord: structuredClone(interfaceRecord),
    vlanRecords: structuredClone(vlanRecords),
    memberships: structuredClone(memberships),
    audits: [],
  }
  let transactionSnapshot
  const client = {
    async query(text, values = []) {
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
      if (text.startsWith('SET TRANSACTION')) return { rows: [] }
      if (text.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [] }
      if (text.includes('FOR UPDATE OF site, device, network_interface')) {
        return { rows: state.interfaceRecord ? [{ ...state.interfaceRecord }] : [] }
      }
      if (/FROM vlans\s+WHERE site_id = \$1 AND id = \$2\s+FOR UPDATE/.test(text)) {
        return {
          rows: state.vlanRecords.filter((row) =>
            row.site_id === values[0] && row.id === values[1]),
        }
      }
      if (/FROM interface_vlan_memberships\s+WHERE id = \$1\s+FOR UPDATE/.test(text)) {
        const row = state.memberships.find(({ id }) => id === values[0])
        return { rows: row ? [{ id: row.id, membership_mode: row.membership_mode }] : [] }
      }
      if (text.startsWith('INSERT INTO interface_vlan_memberships')) {
        if (mutationError) throw mutationError
        const [id, site_id, interface_id, vlan_id, membership_mode] = values
        if (state.memberships.some((row) =>
          row.interface_id === interface_id && row.vlan_id === vlan_id)) {
          throw Object.assign(new Error('duplicate membership'), {
            code: '23505',
            constraint: 'uq_interface_vlan_memberships_interface_vlan',
          })
        }
        if (
          ['access', 'native'].includes(membership_mode)
          && state.memberships.some((row) =>
            row.interface_id === interface_id && row.membership_mode === membership_mode)
        ) {
          throw Object.assign(new Error('membership cardinality'), {
            code: '23505',
            constraint: `pi_interface_vlan_memberships_${membership_mode}`,
          })
        }
        if (
          !state.interfaceRecord
          || state.interfaceRecord.id !== interface_id
          || state.interfaceRecord.site_id !== site_id
          || !state.vlanRecords.some((row) => row.id === vlan_id && row.site_id === site_id)
        ) {
          throw Object.assign(new Error('membership reference'), {
            code: '23503',
            constraint: 'fk_interface_vlan_memberships_vlan',
          })
        }
        state.memberships.push(makeMembership({
          id,
          site_id,
          interface_id,
          vlan_id,
          membership_mode,
        }))
        return { rows: [{ id }] }
      }
      if (text.startsWith('UPDATE interface_vlan_memberships')) {
        if (mutationError) throw mutationError
        const [membership_mode, id] = values
        const row = state.memberships.find((membership) => membership.id === id)
        if (!row || row.membership_mode === membership_mode) return { rows: [] }
        if (
          ['access', 'native'].includes(membership_mode)
          && state.memberships.some((membership) =>
            membership.id !== id
            && membership.interface_id === row.interface_id
            && membership.membership_mode === membership_mode)
        ) {
          throw Object.assign(new Error('membership cardinality'), {
            code: '23505',
            constraint: `pi_interface_vlan_memberships_${membership_mode}`,
          })
        }
        row.membership_mode = membership_mode
        return { rows: [{ id }] }
      }
      if (text.startsWith('DELETE FROM interface_vlan_memberships')) {
        if (mutationError) throw mutationError
        const index = state.memberships.findIndex(({ id }) => id === values[0])
        if (index < 0) return { rows: [] }
        const [removed] = state.memberships.splice(index, 1)
        return { rows: [{ id: removed.id }] }
      }
      if (text.includes('FROM interface_vlan_memberships AS membership')) {
        const rows = state.memberships
          .filter((row) => !text.includes('WHERE membership.id = $1') || row.id === values[0])
          .map((row) => {
            const currentInterface = state.interfaceRecord
            const vlan = state.vlanRecords.find((entry) => entry.id === row.vlan_id)
            return {
              id: row.id,
              site_id: row.site_id,
              site_code: 'OFFICE',
              site_display_name: 'Office',
              site_is_active: currentInterface?.site_is_active ?? true,
              interface_id: row.interface_id,
              interface_name: currentInterface?.interface_name ?? 'Ethernet1',
              interface_vlan_mode: currentInterface?.vlan_mode ?? 'trunk',
              device_id: currentInterface?.device_id ?? deviceId,
              device_name: currentInterface?.device_name ?? 'switch-1',
              device_hostname: currentInterface?.device_hostname ?? null,
              device_status: currentInterface?.device_status ?? 'active',
              vlan_id: row.vlan_id,
              vlan_number: vlan?.vlan_number ?? 120,
              vlan_name: vlan?.name ?? 'Production',
              vlan_description: null,
              membership_mode: row.membership_mode,
              created_at: row.created_at,
            }
          })
        return { rows }
      }
      if (text.startsWith('INSERT INTO public.audit_logs')) {
        state.audits.push(values)
        if (auditFailure) {
          throw Object.assign(new Error('Audit insert failure'), {
            code: 'XX000',
            constraint: 'audit_logs_failure',
          })
        }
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
  const service = createInterfaceVlanMembershipService({
    integrityTransaction: database.withIntegrityTransaction,
    readOnlyTransaction: database.withReadOnlyTransaction,
    isTrustedActor: (context) => Boolean(context?.userId),
    makeMembershipId: () => membershipId,
  })
  return { calls, service, state }
}

function createInput(overrides = {}) {
  return { interfaceId, vlanId, membershipMode: 'tagged', ...overrides }
}

function pgError(code, constraint) {
  return Object.assign(new Error('private database details'), { code, constraint })
}

async function getMembershipErrorResponse(service, input) {
  const controller = createInterfaceVlanMembershipController({
    createInterfaceVlanMembership: (...args) =>
      service.createInterfaceVlanMembership(...args),
  })
  const controllerResponse = {
    status() { assert.fail('Failed requests must not send a success response'); return this },
    json() { assert.fail('Failed requests must not send a success response') },
  }
  let serviceError
  await controller.createInterfaceVlanMembership({
    validated: { body: input },
    auth: actor,
  }, controllerResponse, (error) => { serviceError = error })
  assert.ok(serviceError)

  const response = {
    statusCode: undefined,
    body: undefined,
    status(statusCode) { this.statusCode = statusCode; return this },
    json(body) { this.body = body },
  }
  const originalConsoleError = console.error
  console.error = () => {}
  try {
    errorMiddleware(
      serviceError,
      { method: 'POST', path: '/api/v1/interface-vlan-memberships' },
      response,
      assert.fail,
    )
  } finally {
    console.error = originalConsoleError
  }
  return { serviceError, response }
}

test('creates Access, Tagged, and Native Memberships for Admin and Network Engineer', async () => {
  for (const role of ['admin', 'network-engineer']) {
    for (const membershipMode of ['access', 'tagged', 'native']) {
      const currentInterface = makeInterface({
        vlan_mode: membershipMode === 'access' ? 'access' : 'trunk',
      })
      const { calls: currentCalls, service: currentService, state: currentState } =
        createHarness({ interfaceRecord: currentInterface })
      const result = await currentService.createInterfaceVlanMembership(
        createInput({ membershipMode }),
        { ...actor, role },
      )
      assert.equal(result.id, membershipId)
      assert.equal(result.site.id, siteId)
      assert.equal(result.membershipMode, membershipMode)
      assert.deepEqual(currentState.audits[0].slice(2), [
        'interface_vlan_membership.created',
        'interface_vlan_membership',
        membershipId,
        null,
        'Interface VLAN Membership created.',
      ])
      const lockIndex = currentCalls.findIndex(({ text }) => text.includes('pg_advisory_xact_lock'))
      const interfaceLockIndex = currentCalls.findIndex(({ text }) =>
        text.includes('FOR UPDATE OF site, device, network_interface'))
      const vlanLockIndex = currentCalls.findIndex(({ text }) => /FROM vlans/.test(text))
      const insertIndex = currentCalls.findIndex(({ text }) =>
        text.startsWith('INSERT INTO interface_vlan_memberships'))
      const auditIndex = currentCalls.findIndex(({ text }) => text.startsWith('INSERT INTO public.audit_logs'))
      assert.ok(lockIndex < interfaceLockIndex)
      assert.ok(interfaceLockIndex < vlanLockIndex)
      assert.ok(vlanLockIndex < insertIndex)
      assert.ok(insertIndex < auditIndex)
    }
  }
})

test('permits Create for active and maintenance Devices, rejects inactive Device and inactive Site', async () => {
  for (const status of ['active', 'maintenance']) {
    const { service, state } = createHarness({
      interfaceRecord: makeInterface({ device_status: status, administrative_status: 'disabled' }),
    })
    const result = await service.createInterfaceVlanMembership(createInput(), actor)
    assert.equal(result.interface.device.status, status)
    assert.equal(state.memberships.length, 1)
  }

  const inactiveDevice = createHarness({
    interfaceRecord: makeInterface({ device_status: 'inactive' }),
  })
  await assert.rejects(
    inactiveDevice.service.createInterfaceVlanMembership(createInput(), actor),
    { code: 'INTERFACE_VLAN_MEMBERSHIP_DEVICE_INACTIVE', statusCode: 422 },
  )
  const inactiveSite = createHarness({
    interfaceRecord: makeInterface({ site_is_active: false }),
  })
  await assert.rejects(
    inactiveSite.service.createInterfaceVlanMembership(createInput(), actor),
    { code: 'SITE_INACTIVE', statusCode: 409 },
  )
})

test('rejects invalid Create fields, ownership, and missing references', async () => {
  const invalidCases = [
    [{ vlanId, membershipMode: 'tagged' }, 'INVALID_INTERFACE_VLAN_MEMBERSHIP_INTERFACE_ID'],
    [{ interfaceId: 'bad', vlanId, membershipMode: 'tagged' }, 'INVALID_INTERFACE_VLAN_MEMBERSHIP_INTERFACE_ID'],
    [{ interfaceId, vlanId: 'bad', membershipMode: 'tagged' }, 'INVALID_INTERFACE_VLAN_MEMBERSHIP_VLAN_ID'],
    [{ interfaceId, vlanId, membershipMode: 'other' }, 'INVALID_INTERFACE_VLAN_MEMBERSHIP_MODE'],
    [{ ...createInput(), siteId }, 'INVALID_INTERFACE_VLAN_MEMBERSHIP_INPUT'],
    [{ ...createInput(), requestId: membershipId }, 'INVALID_INTERFACE_VLAN_MEMBERSHIP_INPUT'],
  ]
  for (const [input, code] of invalidCases) {
    const { service } = createHarness()
    await assert.rejects(service.createInterfaceVlanMembership(input, actor), { code })
  }

  const noInterface = createHarness({ interfaceRecord: null })
  await assert.rejects(
    noInterface.service.createInterfaceVlanMembership(createInput(), actor),
    { code: 'INTERFACE_VLAN_MEMBERSHIP_INTERFACE_NOT_FOUND' },
  )
  const crossSiteVlan = createHarness({
    vlanRecords: [{ id: vlanId, site_id: '00000000-0000-4000-8000-000000000007' }],
  })
  await assert.rejects(
    crossSiteVlan.service.createInterfaceVlanMembership(createInput(), actor),
    { code: 'INTERFACE_VLAN_MEMBERSHIP_VLAN_NOT_FOUND' },
  )
})

test('rejects Viewer and untrusted Service calls for all write operations', async () => {
  const existing = makeMembership()
  const { service } = createHarness({ memberships: [existing] })
  for (const action of [
    () => service.createInterfaceVlanMembership(createInput(), { ...actor, role: 'viewer' }),
    () => service.updateInterfaceVlanMembership(membershipId, { membershipMode: 'native' }, {
      ...actor,
      role: 'viewer',
    }),
    () => service.removeInterfaceVlanMembership(membershipId, { ...actor, role: 'viewer' }),
  ]) {
    await assert.rejects(action(), { statusCode: 403, code: 'FORBIDDEN' })
  }
  await assert.rejects(service.createInterfaceVlanMembership(createInput(), null), {
    statusCode: 401,
    code: 'AUTHENTICATION_REQUIRED',
  })
})

test('maps duplicate Interface/VLAN, Access, and Native uniqueness violations only', async () => {
  const duplicate = createHarness({ memberships: [makeMembership()] })
  await assert.rejects(
    duplicate.service.createInterfaceVlanMembership(createInput({ membershipMode: 'native' }), actor),
    { statusCode: 409, code: 'INTERFACE_VLAN_MEMBERSHIP_ALREADY_EXISTS' },
  )

  const access = createHarness({ memberships: [makeMembership({
    id: '00000000-0000-4000-8000-000000000007',
    vlan_id: '00000000-0000-4000-8000-000000000008',
    membership_mode: 'access',
  })] })
  await assert.rejects(
    access.service.createInterfaceVlanMembership(createInput({ membershipMode: 'access' }), actor),
    { statusCode: 409, code: 'INTERFACE_VLAN_ACCESS_MEMBERSHIP_CONFLICT' },
  )

  const native = createHarness({ memberships: [makeMembership({
    id: '00000000-0000-4000-8000-000000000007',
    vlan_id: '00000000-0000-4000-8000-000000000008',
    membership_mode: 'native',
  })] })
  await assert.rejects(
    native.service.createInterfaceVlanMembership(createInput({ membershipMode: 'native' }), actor),
    { statusCode: 409, code: 'INTERFACE_VLAN_NATIVE_MEMBERSHIP_CONFLICT' },
  )

  const unrelated = createHarness({ mutationError: pgError('23505', 'unrelated_constraint') })
  await assert.rejects(
    unrelated.service.createInterfaceVlanMembership(createInput(), actor),
    { statusCode: 500, code: 'DATABASE_OPERATION_FAILED' },
  )
})

test('serializes recognized Membership conflicts without exposing database details', async () => {
  const uniqueConflict = createHarness({ memberships: [makeMembership()] })
  const uniqueResult = await getMembershipErrorResponse(
    uniqueConflict.service,
    createInput({ membershipMode: 'native' }),
  )
  assert.equal(uniqueResult.response.statusCode, 409)
  assert.deepEqual(uniqueResult.response.body, {
    status: 'error',
    error: {
      code: 'INTERFACE_VLAN_MEMBERSHIP_ALREADY_EXISTS',
      message: 'A Membership for this Interface and VLAN already exists.',
    },
  })

  const deferredConflict = createHarness({
    commitError: pgError('23514', 'ck_interface_vlan_mode_membership_compatibility'),
  })
  const deferredResult = await getMembershipErrorResponse(
    deferredConflict.service,
    createInput({ membershipMode: 'access' }),
  )
  assert.equal(deferredResult.response.statusCode, 409)
  assert.deepEqual(deferredResult.response.body, {
    status: 'error',
    error: {
      code: 'INTERFACE_VLAN_MEMBERSHIP_CONFLICT',
      message: 'Interface VLAN mode conflicts with existing memberships.',
    },
  })

  const publicResponses = JSON.stringify([
    uniqueResult.response.body,
    deferredResult.response.body,
  ])
  for (const internalDetail of [
    'uq_interface_vlan_memberships_interface_vlan',
    'ck_interface_vlan_mode_membership_compatibility',
    'interface_vlan_memberships',
    'membership_mode',
    '23505',
    '23514',
    'private database details',
    'INSERT',
    'constraint',
  ]) {
    assert.equal(publicResponses.includes(internalDetail), false, internalDetail)
  }
})

test('keeps internal database causes off the public error envelope', async () => {
  const rawDatabaseError = Object.assign(
    new Error('INSERT INTO interface_vlan_memberships failed at private_table'),
    { code: 'XX000', constraint: 'private_internal_constraint' },
  )
  const failing = createHarness({ mutationError: rawDatabaseError })
  const { serviceError, response } = await getMembershipErrorResponse(
    failing.service,
    createInput(),
  )

  assert.equal(serviceError.code, 'DATABASE_OPERATION_FAILED')
  assert.equal(serviceError.cause.code, 'DATABASE_OPERATION_FAILED')
  assert.equal(serviceError.cause.cause, rawDatabaseError)
  assert.equal(response.statusCode, 500)
  assert.deepEqual(response.body, {
    status: 'error',
    error: {
      code: 'DATABASE_OPERATION_FAILED',
      message: 'Database operation failed',
    },
  })
  assert.doesNotMatch(
    JSON.stringify(response.body),
    /private_internal_constraint|private_table|INSERT INTO|XX000/,
  )
})

test('maps only the recognized deferred compatibility constraint at commit and rolls back', async () => {
  const { service, state } = createHarness({
    commitError: pgError('23514', 'ck_interface_vlan_mode_membership_compatibility'),
  })
  await assert.rejects(
    service.createInterfaceVlanMembership(createInput({ membershipMode: 'access' }), actor),
    { statusCode: 409, code: 'INTERFACE_VLAN_MEMBERSHIP_CONFLICT' },
  )
  assert.deepEqual(state.memberships, [])
  assert.deepEqual(state.audits, [])

  const unknown = createHarness({ commitError: pgError('23514', 'some_other_constraint') })
  await assert.rejects(
    unknown.service.createInterfaceVlanMembership(createInput(), actor),
    { statusCode: 503, code: 'DATABASE_UNAVAILABLE' },
  )
})

test('rejects NULL/Access/Trunk-incompatible Memberships through deferred validation', async () => {
  for (const [vlanMode, membershipMode] of [
    [null, 'tagged'],
    ['access', 'native'],
    ['trunk', 'access'],
  ]) {
    const { service, state } = createHarness({
      interfaceRecord: makeInterface({ vlan_mode: vlanMode }),
      commitError: pgError('23514', 'ck_interface_vlan_mode_membership_compatibility'),
    })
    await assert.rejects(
      service.createInterfaceVlanMembership(createInput({ membershipMode }), actor),
      { statusCode: 409, code: 'INTERFACE_VLAN_MEMBERSHIP_CONFLICT' },
    )
    assert.deepEqual(state.memberships, [])
    assert.deepEqual(state.audits, [])
  }
})

test('maps only the Membership composite foreign-key violations to a safe conflict', async () => {
  const { service } = createHarness({
    mutationError: pgError('23503', 'fk_interface_vlan_memberships_interface'),
  })

  test('rolls back Update and Remove when deferred validation fails at commit', async () => {
    const existing = makeMembership()
    const update = createHarness({
      memberships: [existing],
      commitError: pgError('23514', 'ck_interface_vlan_mode_membership_compatibility'),
    })
    await assert.rejects(
      update.service.updateInterfaceVlanMembership(
        membershipId,
        { membershipMode: 'native' },
        actor,
      ),
      { statusCode: 409, code: 'INTERFACE_VLAN_MEMBERSHIP_CONFLICT' },
    )
    assert.equal(update.state.memberships[0].membership_mode, 'tagged')
    assert.deepEqual(update.state.audits, [])

    const remove = createHarness({
      memberships: [existing],
      commitError: pgError('23514', 'ck_interface_vlan_mode_membership_compatibility'),
    })
    await assert.rejects(
      remove.service.removeInterfaceVlanMembership(membershipId, actor),
      { statusCode: 409, code: 'INTERFACE_VLAN_MEMBERSHIP_CONFLICT' },
    )
    assert.equal(remove.state.memberships.length, 1)
    assert.deepEqual(remove.state.audits, [])
  })
  await assert.rejects(
    service.createInterfaceVlanMembership(createInput(), actor),
    { statusCode: 409, code: 'INTERFACE_VLAN_MEMBERSHIP_REFERENCE_CONFLICT' },
  )
})

test('updates Membership mode and audits once; same-mode Update is a true no-op', async () => {
  const existing = makeMembership()
  const { calls, service, state } = createHarness({ memberships: [existing] })
  const updated = await service.updateInterfaceVlanMembership(
    membershipId,
    { membershipMode: 'native' },
    actor,
    requestId,
  )
  assert.equal(updated.membershipMode, 'native')
  assert.equal(state.audits[0][2], 'interface_vlan_membership.updated')
  assert.equal(state.audits[0][3], 'interface_vlan_membership')
  assert.equal(state.audits[0][4], membershipId)
  assert.equal(state.audits[0][5], requestId)

  const updateCount = calls.filter(({ text }) =>
    text.startsWith('UPDATE interface_vlan_memberships')).length
  const auditCount = state.audits.length
  const noop = await service.updateInterfaceVlanMembership(
    membershipId,
    { membershipMode: 'native' },
    actor,
  )
  assert.equal(noop.membershipMode, 'native')
  assert.equal(calls.filter(({ text }) =>
    text.startsWith('UPDATE interface_vlan_memberships')).length, updateCount)
  assert.equal(state.audits.length, auditCount)
})

test('allows Update and Remove under inactive Site or Device and returns 404 for missing IDs', async () => {
  const inactive = createHarness({
    interfaceRecord: makeInterface({ site_is_active: false, device_status: 'inactive' }),
    memberships: [makeMembership()],
  })
  const updated = await inactive.service.updateInterfaceVlanMembership(
    membershipId,
    { membershipMode: 'native' },
    actor,
  )
  assert.equal(updated.membershipMode, 'native')
  await inactive.service.removeInterfaceVlanMembership(membershipId, actor)
  assert.equal(inactive.state.memberships.length, 0)
  assert.equal(inactive.state.audits.length, 2)

  await assert.rejects(
    inactive.service.updateInterfaceVlanMembership(
      '00000000-0000-4000-8000-000000000009',
      { membershipMode: 'access' },
      actor,
    ),
    { statusCode: 404, code: 'INTERFACE_VLAN_MEMBERSHIP_NOT_FOUND' },
  )
  await assert.rejects(
    inactive.service.removeInterfaceVlanMembership(
      '00000000-0000-4000-8000-000000000009',
      actor,
    ),
    { statusCode: 404, code: 'INTERFACE_VLAN_MEMBERSHIP_NOT_FOUND' },
  )
})

test('rejects invalid Update fields and maps partial-index conflicts', async () => {
  const service = createHarness({ memberships: [makeMembership()] }).service
  for (const input of [
    {},
    { membershipMode: 'invalid' },
    { membershipMode: 'access', vlanId },
    { membershipMode: 'access', siteId },
  ]) {
    await assert.rejects(
      service.updateInterfaceVlanMembership(membershipId, input, actor),
      { statusCode: 422 },
    )
  }

  const conflict = createHarness({
    memberships: [
      makeMembership(),
      makeMembership({
        id: '00000000-0000-4000-8000-000000000007',
        vlan_id: '00000000-0000-4000-8000-000000000008',
        membership_mode: 'access',
      }),
    ],
  })
  await assert.rejects(
    conflict.service.updateInterfaceVlanMembership(
      membershipId,
      { membershipMode: 'access' },
      actor,
    ),
    { statusCode: 409, code: 'INTERFACE_VLAN_ACCESS_MEMBERSHIP_CONFLICT' },
  )
})

test('removes exactly one Membership and records the approved Remove Audit event', async () => {
  const { service, state } = createHarness({ memberships: [makeMembership()] })
  const result = await service.removeInterfaceVlanMembership(membershipId, actor, requestId)
  assert.equal(result, undefined)
  assert.deepEqual(state.memberships, [])
  assert.equal(state.audits.length, 1)
  assert.equal(state.audits[0][2], 'interface_vlan_membership.removed')
  assert.equal(state.audits[0][3], 'interface_vlan_membership')
  assert.equal(state.audits[0][4], membershipId)
  assert.equal(state.audits[0][5], requestId)
})

test('preserves Request ID on Membership Create Audit events', async () => {
  const { service, state } = createHarness()
  await service.createInterfaceVlanMembership(createInput(), actor, requestId)
  assert.equal(state.audits[0][2], 'interface_vlan_membership.created')
  assert.equal(state.audits[0][5], requestId)
})

test('Audit failure rolls back Create, Update, and Remove mutations', async () => {
  const create = createHarness({ auditFailure: true })
  await assert.rejects(
    create.service.createInterfaceVlanMembership(createInput(), actor),
    { code: 'DATABASE_OPERATION_FAILED' },
  )
  assert.deepEqual(create.state.memberships, [])
  assert.deepEqual(create.state.audits, [])

  const update = createHarness({ memberships: [makeMembership()], auditFailure: true })
  await assert.rejects(
    update.service.updateInterfaceVlanMembership(membershipId, { membershipMode: 'native' }, actor),
    { code: 'DATABASE_OPERATION_FAILED' },
  )
  assert.equal(update.state.memberships[0].membership_mode, 'tagged')
  assert.deepEqual(update.state.audits, [])

  const remove = createHarness({ memberships: [makeMembership()], auditFailure: true })
  await assert.rejects(
    remove.service.removeInterfaceVlanMembership(membershipId, actor),
    { code: 'DATABASE_OPERATION_FAILED' },
  )
  assert.equal(remove.state.memberships.length, 1)
  assert.deepEqual(remove.state.audits, [])
})
