import assert from 'node:assert/strict'
import test from 'node:test'
import { createInterfaceIpAssignmentService } from '../../src/services/interfaceIpAssignmentService.js'

const assignmentId = '00000000-0000-4000-8000-000000000001'
const interfaceId = '00000000-0000-4000-8000-000000000002'
const ipAddressId = '00000000-0000-4000-8000-000000000003'
const siteId = '00000000-0000-4000-8000-000000000004'
const prefixId = '00000000-0000-4000-8000-000000000005'
const deviceId = '00000000-0000-4000-8000-000000000006'
const assignedAt = new Date('2026-01-01T00:00:00Z')

function assignmentRow(overrides = {}) {
  return {
    id: assignmentId,
    site_id: siteId,
    site_code: 'HEAD-OFFICE',
    site_display_name: 'Head Office',
    site_is_active: true,
    interface_id: interfaceId,
    interface_name: 'Ethernet-1',
    interface_administrative_status: 'enabled',
    device_id: deviceId,
    device_name: 'edge-switch',
    device_hostname: 'edge-01',
    device_status: 'active',
    ip_address_id: ipAddressId,
    ip_address_address: '192.0.2.10',
    ip_address_description: 'Gateway',
    prefix_id: prefixId,
    prefix_value: '192.0.2.0/24',
    assigned_at: assignedAt,
    released_at: null,
    ...overrides,
  }
}

test('lists and gets safe assignment details', async () => {
  const service = createInterfaceIpAssignmentService({
    readOnlyTransaction: async (operation) => operation({
      async query() { return { rows: [assignmentRow()] } },
    }),
  })

  const assignments = await service.listInterfaceIpAssignments()
  assert.equal(assignments.length, 1)
  assert.deepEqual(assignments[0].assignedAt, assignedAt)
  assert.equal(assignments[0].ipAddress.address, '192.0.2.10')

  const assignment = await service.getInterfaceIpAssignment(assignmentId)
  assert.equal(assignment.id, assignmentId)
})

test('creates and releases an assignment through write transaction semantics', async () => {
  const auditEvents = []
  const service = createInterfaceIpAssignmentService({
    isTrustedActor: () => true,
    integrityTransaction: async (operation) => operation({
      query: async (sql, values) => {
        if (sql.includes('SELECT id, site_id, s.is_active AS site_is_active')) {
          return { rows: [{ id: interfaceId, site_id: siteId, site_is_active: true, device_status: 'active' }] }
        }
        if (sql.includes('SELECT ip.id, ip.site_id, p.id AS prefix_id')) {
          return { rows: [{ id: ipAddressId, site_id: siteId, site_is_active: true, prefix_retired_at: null }] }
        }
        if (sql.includes('FROM interface_ip_assignments') && sql.includes('WHERE site_id =')) {
          return { rows: [] }
        }
        if (sql.includes('INSERT INTO interface_ip_assignments')) {
          return { rows: [{ id: assignmentId }] }
        }
        if (sql.includes('UPDATE interface_ip_assignments')) {
          return { rows: [{ id: assignmentId }] }
        }
        return { rows: [assignmentRow()] }
      },
    }),
    writeAudit: async (_transaction, event) => { auditEvents.push(event) },
    makeAssignmentId: () => assignmentId,
  })

  const created = await service.createInterfaceIpAssignment({
    interfaceId,
    ipAddressId,
  }, { userId: '00000000-0000-4000-8000-000000000007', role: 'admin' })
  assert.equal(created.id, assignmentId)
  assert.deepEqual(auditEvents.map(({ type, resourceId }) => [type, resourceId]), [
    ['interface_ip_assignment.created', assignmentId],
  ])

  const released = await service.releaseInterfaceIpAssignment(assignmentId, {
    userId: '00000000-0000-4000-8000-000000000007', role: 'admin',
  })
  assert.equal(released.id, assignmentId)
  assert.deepEqual(auditEvents.map(({ type, resourceId }) => [type, resourceId]), [
    ['interface_ip_assignment.created', assignmentId],
    ['interface_ip_assignment.released', assignmentId],
  ])
})

function createAssignmentHarness({
  interfaceRecord = {
    id: interfaceId,
    site_id: siteId,
    site_is_active: true,
    device_status: 'active',
  },
  ipRecord = {
    id: ipAddressId,
    site_id: siteId,
    site_is_active: true,
    prefix_retired_at: null,
  },
  activeAssignment = false,
  auditFailure = false,
} = {}) {
  const statements = []
  const auditEvents = []
  let isActive = activeAssignment
  let isReleased = false
  const transaction = {
    async query(sql) {
      statements.push(sql)
      if (sql.includes('SELECT i.id, i.site_id')) return { rows: [interfaceRecord] }
      if (sql.includes('SELECT ip.id, ip.site_id, p.id AS prefix_id')) return { rows: [ipRecord] }
      if (sql.includes('FROM interface_ip_assignments') && sql.includes('released_at IS NULL')) {
        return { rows: isActive ? [{ id: assignmentId }] : [] }
      }
      if (sql.includes('INSERT INTO interface_ip_assignments')) {
        isActive = true
        isReleased = false
        return { rows: [{ id: assignmentId }] }
      }
      if (sql.includes('SELECT id, site_id, interface_id, ip_address_id, assigned_at, released_at')) {
        return {
          rows: [{
            id: assignmentId,
            site_id: siteId,
            interface_id: interfaceId,
            ip_address_id: ipAddressId,
            assigned_at: assignedAt,
            released_at: isReleased ? new Date('2026-02-01T00:00:00Z') : null,
          }],
        }
      }
      if (sql.includes('UPDATE interface_ip_assignments')) {
        isActive = false
        isReleased = true
        return { rows: [{ id: assignmentId }] }
      }
      if (sql.includes('assignment.id') && sql.includes('FROM interface_ip_assignments AS assignment')) {
        return { rows: [assignmentRow({
        site_is_active: interfaceRecord.site_is_active,
        device_status: interfaceRecord.device_status,
        interface_administrative_status: 'disabled',
        released_at: isReleased ? new Date('2026-02-01T00:00:00Z') : null,
        })] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  }
  const service = createInterfaceIpAssignmentService({
    isTrustedActor: () => true,
    integrityTransaction: (operation) => operation(transaction),
    writeAudit: async (_transaction, event) => {
      auditEvents.push(event)
      if (auditFailure) throw new Error('test Audit failure')
    },
    makeAssignmentId: () => assignmentId,
  })
  return { service, statements, auditEvents }
}

test('allows active and maintenance Devices and disabled Interfaces', async () => {
  for (const deviceStatus of ['active', 'maintenance']) {
    const context = createAssignmentHarness({
      interfaceRecord: {
        id: interfaceId,
        site_id: siteId,
        site_is_active: true,
        device_status: deviceStatus,
      },
    })
    const result = await context.service.createInterfaceIpAssignment({
      interfaceId,
      ipAddressId,
    }, { userId: '00000000-0000-4000-8000-000000000007', role: 'network-engineer' })

    assert.equal(result.interface.administrativeStatus, 'disabled')
    assert.ok(context.statements.some((sql) => sql.includes('INSERT INTO interface_ip_assignments')))
  }
})

test('rejects inactive Site or Device, cross-Site IP, retired Prefix, and an active duplicate', async () => {
  const rejectedCases = [
    {
      options: {
        interfaceRecord: { id: interfaceId, site_id: siteId, site_is_active: false, device_status: 'active' },
      },
      code: 'SITE_INACTIVE',
    },
    {
      options: {
        interfaceRecord: { id: interfaceId, site_id: siteId, site_is_active: true, device_status: 'inactive' },
      },
      code: 'DEVICE_INACTIVE',
    },
    {
      options: {
        ipRecord: { id: ipAddressId, site_id: '00000000-0000-4000-8000-000000000008', site_is_active: true, prefix_retired_at: null },
      },
      code: 'INTERFACE_IP_ASSIGNMENT_SITE_CONFLICT',
    },
    {
      options: {
        ipRecord: { id: ipAddressId, site_id: siteId, site_is_active: true, prefix_retired_at: new Date() },
      },
      code: 'PREFIX_ALREADY_RETIRED',
    },
    { options: { activeAssignment: true }, code: 'IP_ADDRESS_ALREADY_ASSIGNED' },
  ]

  for (const { options, code } of rejectedCases) {
    const context = createAssignmentHarness(options)
    await assert.rejects(context.service.createInterfaceIpAssignment({
      interfaceId,
      ipAddressId,
    }, { userId: '00000000-0000-4000-8000-000000000007', role: 'admin' }), {
      code,
      statusCode: 409,
    })
    assert.equal(context.statements.some((sql) => sql.includes('INSERT INTO interface_ip_assignments')), false)
    assert.deepEqual(context.auditEvents, [])
  }
})

test('Release preserves history, allows reassignment, and rejects repeated Release', async () => {
  const context = createAssignmentHarness({
    interfaceRecord: {
      id: interfaceId,
      site_id: siteId,
      site_is_active: false,
      device_status: 'inactive',
    },
    ipRecord: {
      id: ipAddressId,
      site_id: siteId,
      site_is_active: false,
      prefix_retired_at: new Date('2026-02-01T00:00:00Z'),
    },
  })
  const actor = { userId: '00000000-0000-4000-8000-000000000007', role: 'admin' }
  const released = await context.service.releaseInterfaceIpAssignment(assignmentId, actor)

  assert.ok(released.releasedAt instanceof Date)
  assert.equal(context.statements.some((sql) => sql.startsWith('DELETE')), false)
  assert.equal(context.auditEvents[0].type, 'interface_ip_assignment.released')

  const activeLifecycle = createAssignmentHarness()
  await activeLifecycle.service.releaseInterfaceIpAssignment(assignmentId, actor)
  const reassigned = await activeLifecycle.service.createInterfaceIpAssignment({
    interfaceId,
    ipAddressId,
  }, actor)
  assert.equal(reassigned.releasedAt, null)
  assert.equal(activeLifecycle.auditEvents[1].type, 'interface_ip_assignment.created')

  await assert.rejects(context.service.releaseInterfaceIpAssignment(assignmentId, actor), {
    code: 'ASSIGNMENT_ALREADY_RELEASED',
    statusCode: 409,
  })
})

test('does not convert Audit failure into success', async () => {
  const context = createAssignmentHarness({ auditFailure: true })
  await assert.rejects(context.service.createInterfaceIpAssignment({
    interfaceId,
    ipAddressId,
  }, { userId: '00000000-0000-4000-8000-000000000007', role: 'admin' }), /test Audit failure/)
})

test('maps active-assignment uniqueness failures to a sanitized conflict', async () => {
  let mapCommitError
  const service = createInterfaceIpAssignmentService({
    isTrustedActor: () => true,
    integrityTransaction: async (_operation, options) => {
      mapCommitError = options.mapCommitError
    },
  })

  await service.createInterfaceIpAssignment({ interfaceId, ipAddressId }, {
    userId: '00000000-0000-4000-8000-000000000007',
    role: 'admin',
  })

  const mapped = mapCommitError({
    code: '23505',
    constraint: 'pi_interface_ip_assignments_active_ip',
    message: 'private SQL detail',
  })
  assert.equal(mapped.code, 'IP_ADDRESS_ALREADY_ASSIGNED')
  assert.equal(mapped.statusCode, 409)
  assert.doesNotMatch(mapped.message, /private SQL detail/)
})
