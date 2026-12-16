import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuditRepository } from '../../src/repositories/auditRepository.js'
import { writeAuditEvent } from '../../src/services/auditWriter.js'

const userId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'
const auditId = '00000000-0000-4000-8000-000000000003'

function createClient() {
  const calls = []
  const client = {
    async query(text, values) {
      calls.push({ text, values })
      return { rows: [{ id: auditId }] }
    },
  }
  return { calls, client }
}

test('persists only allowlisted event fields through parameterized audit_logs insert', async () => {
  const { calls, client } = createClient()
  const repository = createAuditRepository(client, { makeId: () => auditId })

  await repository.insertAuditEvent({
    type: 'auth.login.succeeded',
    actorUserId: userId,
    resourceId: userId,
    requestId,
  })

  assert.equal(calls.length, 1)
  assert.match(calls[0].text, /INSERT INTO public\.audit_logs/)
  assert.match(calls[0].text, /id, occurred_at, actor_user_id, actor_label, action, resource_type/)
  assert.match(calls[0].text, /resource_id, request_id, summary/)
  assert.match(calls[0].text, /\$1, clock_timestamp\(\), \$2, NULL, \$3, \$4, \$5, \$6, \$7/)
  assert.deepEqual(calls[0].values, [
    auditId,
    userId,
    'auth.login.succeeded',
    'user',
    userId,
    requestId,
    'Successful authentication.',
  ])
})

test('writes the three approved Site events with fixed site resource mapping and summaries', async () => {
  const { calls, client } = createClient()
  const repository = createAuditRepository(client, { makeId: () => auditId })

  for (const [type, summary] of [
    ['site.created', 'Site created.'],
    ['site.updated', 'Site updated.'],
    ['site.deactivated', 'Site deactivated.'],
  ]) {
    await repository.insertAuditEvent({
      type,
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
    })
    assert.deepEqual(calls.at(-1).values, [
      auditId,
      userId,
      type,
      'site',
      requestId,
      null,
      summary,
    ])
  }
  assert.equal(calls.length, 3)
})

test('writes the three approved Device events with fixed device resource mapping and summaries', async () => {
  const { calls, client } = createClient()
  const repository = createAuditRepository(client, { makeId: () => auditId })

  for (const [type, summary] of [
    ['device.created', 'Device created.'],
    ['device.updated', 'Device updated.'],
    ['device.status_changed', 'Device status changed.'],
  ]) {
    await repository.insertAuditEvent({
      type,
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
    })
    assert.deepEqual(calls.at(-1).values, [
      auditId,
      userId,
      type,
      'device',
      requestId,
      null,
      summary,
    ])
  }
  assert.equal(calls.length, 3)
})

test('writes the approved Interface events with fixed Interface resource mapping and summaries', async () => {
  const { calls, client } = createClient()
  const repository = createAuditRepository(client, { makeId: () => auditId })

  for (const [type, summary] of [
    ['interface.created', 'Interface created.'],
    ['interface.updated', 'Interface updated.'],
  ]) {
    await repository.insertAuditEvent({
      type,
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
    })
    assert.deepEqual(calls.at(-1).values, [
      auditId,
      userId,
      type,
      'interface',
      requestId,
      null,
      summary,
    ])
  }
  assert.equal(calls.length, 2)
})

test('writes the approved Physical Connection events with fixed resource mapping', async () => {
  const { calls, client } = createClient()
  const repository = createAuditRepository(client, { makeId: () => auditId })
  const events = [
    ['connection.created', 'Physical Connection created.'],
    ['connection.updated', 'Physical Connection updated.'],
    ['connection.ended', 'Physical Connection ended.'],
  ]

  for (const [type] of events) {
    await repository.insertAuditEvent({
      type,
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
    })
  }

  assert.deepEqual(calls.map(({ values }) => [
    values[2],
    values[3],
    values[4],
    values[6],
  ]), events.map(([type, summary]) => [
    type,
    'connection',
    requestId,
    summary,
  ]))
})

test('writes the approved VLAN events with fixed VLAN resource mapping and summaries', async () => {
  const { calls, client } = createClient()
  const repository = createAuditRepository(client, { makeId: () => auditId })

  for (const [type, summary] of [
    ['vlan.created', 'VLAN created.'],
    ['vlan.updated', 'VLAN updated.'],
  ]) {
    await repository.insertAuditEvent({
      type,
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
    })
    assert.deepEqual(calls.at(-1).values, [
      auditId,
      userId,
      type,
      'vlan',
      requestId,
      null,
      summary,
    ])
  }
  assert.equal(calls.length, 2)
})

test('writes the approved Interface VLAN Membership events with fixed resource mapping', async () => {
  const { calls, client } = createClient()
  const repository = createAuditRepository(client, { makeId: () => auditId })

  for (const [type, summary] of [
    ['interface_vlan_membership.created', 'Interface VLAN Membership created.'],
    ['interface_vlan_membership.updated', 'Interface VLAN Membership updated.'],
    ['interface_vlan_membership.removed', 'Interface VLAN Membership removed.'],
  ]) {
    await repository.insertAuditEvent({
      type,
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
    })
    assert.deepEqual(calls.at(-1).values, [
      auditId,
      userId,
      type,
      'interface_vlan_membership',
      requestId,
      null,
      summary,
    ])
  }
  assert.equal(calls.length, 3)
})

test('writes all approved IPAM events with fixed resource types, summaries, and resource IDs', async () => {
  const { calls, client } = createClient()
  const events = [
    ['network_prefix.created', 'network_prefix', 'Network Prefix created.'],
    ['network_prefix.updated', 'network_prefix', 'Network Prefix updated.'],
    ['network_prefix.replaced', 'network_prefix', 'Network Prefix replaced.'],
    ['network_prefix.retired', 'network_prefix', 'Network Prefix retired.'],
    ['ip_address.created', 'ip_address', 'IP Address created.'],
    ['ip_address.updated', 'ip_address', 'IP Address updated.'],
    ['interface_ip_assignment.created', 'interface_ip_assignment', 'Interface IP Assignment created.'],
    ['interface_ip_assignment.released', 'interface_ip_assignment', 'Interface IP Assignment released.'],
  ]

  for (const [type] of events) {
    await writeAuditEvent(client, {
      type,
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
    })
  }

  assert.deepEqual(calls.map(({ values }) => [
    values[2],
    values[3],
    values[4],
    values[6],
  ]), events.map(([type, resourceType, summary]) => [
    type,
    resourceType,
    requestId,
    summary,
  ]))
  assert.equal(calls.length, events.length)
})

test('records the approved Rack and Placement events with fixed resource mappings', async () => {
  const { calls, client } = createClient()
  const repository = createAuditRepository(client, { makeId: () => auditId })
  const events = [
    ['rack.created', 'rack', 'Rack created.'],
    ['rack.updated', 'rack', 'Rack updated.'],
    ['rack_placement.created', 'rack_placement', 'Rack Placement created.'],
    ['rack_placement.ended', 'rack_placement', 'Rack Placement ended.'],
  ]

  for (const [type] of events) {
    await repository.insertAuditEvent({
      type,
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
    })
  }

  assert.deepEqual(calls.map(({ values }) => [
    values[2],
    values[3],
    values[4],
    values[6],
  ]), events.map(([type, resourceType, summary]) => [
    type,
    resourceType,
    requestId,
    summary,
  ]))
})

test('rejects unknown event types, malformed IDs, and unsupported secret-bearing properties', async () => {
  const { calls, client } = createClient()
  const repository = createAuditRepository(client, { makeId: () => auditId })

  for (const event of [
    { type: 'unknown.event', actorUserId: userId, resourceId: userId, requestId: null },
    { type: 'auth.login.succeeded', actorUserId: null, resourceId: userId, requestId: null },
    { type: 'auth.login.succeeded', actorUserId: userId, resourceId: 'not-a-uuid', requestId: null },
    {
      type: 'auth.login.succeeded',
      actorUserId: userId,
      resourceId: userId,
      requestId: null,
      password: 'should-not-be-accepted',
    },
    {
      type: 'auth.login.succeeded',
      actorUserId: userId,
      resourceId: userId,
      requestId: null,
      tokenDigest: Buffer.alloc(32),
    },
    {
      type: 'auth.initial_admin_bootstrap',
      actorUserId: null,
      resourceId: userId,
      requestId: null,
    },
    {
      resourceId: userId,
      requestId: null,
      actorLabel: 'caller-controlled',
    },
  ]) {
    await assert.rejects(repository.insertAuditEvent(event), TypeError)
  }

  assert.equal(calls.length, 0)
})

test('requires the caller transaction and returns no pre-commit success result', async () => {
  const { calls, client } = createClient()

  await assert.rejects(writeAuditEvent({}, {
    type: 'auth.login.succeeded',
    actorUserId: userId,
    resourceId: userId,
    requestId: null,
  }), TypeError)

  const result = await writeAuditEvent(client, {
    type: 'auth.logout.succeeded',
    actorUserId: userId,
    resourceId: requestId,
    requestId: null,
  })

  assert.equal(result, undefined)
  assert.equal(calls.length, 1)
})

test('ordinary Writer rejects null actors and callers cannot submit Bootstrap through the generic API', async () => {
  const { client, calls } = createClient()

  await assert.rejects(writeAuditEvent(client, {
    type: 'auth.logout.succeeded',
    actorUserId: null,
    resourceId: userId,
    requestId: null,
  }), TypeError)
  await assert.rejects(writeAuditEvent(client, {
    type: 'auth.initial_admin_bootstrap',
    actorUserId: userId,
    resourceId: userId,
    requestId: null,
  }), TypeError)

  assert.equal(calls.length, 0)
})

test('exposes no audit update, delete, or truncate repository methods', () => {
  const { client } = createClient()
  const repository = createAuditRepository(client)

  assert.deepEqual(Object.keys(repository), ['insertAuditEvent'])
  assert.equal(repository.updateAuditEvent, undefined)
  assert.equal(repository.deleteAuditEvent, undefined)
  assert.equal(repository.truncateAuditLogs, undefined)
})

test('records allowlisted User lifecycle events and both Role codes in the fixed Audit summary', async () => {
  const { calls, client } = createClient()
  const repository = createAuditRepository(client, { makeId: () => auditId })

  for (const type of ['user.created', 'user.profile_updated']) {
    await repository.insertAuditEvent({
      type,
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
    })
  }
  await repository.insertAuditEvent({
    type: 'user.role_changed',
    actorUserId: userId,
    resourceId: requestId,
    requestId: null,
    previousRoleCode: 'network-engineer',
    newRoleCode: 'viewer',
  })

  assert.equal(calls.length, 3)
  assert.deepEqual(calls.map((call) => call.values[2]), [
    'user.created',
    'user.profile_updated',
    'user.role_changed',
  ])
  assert.equal(calls[2].values[6], 'User Role changed from network-engineer to viewer.')
  assert.equal(calls[2].values[1], userId)
})

test('records only the approved Device Type events with the Device Type resource mapping', async () => {
  const { calls, client } = createClient()
  const repository = createAuditRepository(client, { makeId: () => auditId })
  const events = [
    ['device_type.created', 'Device Type created.'],
    ['device_type.updated', 'Device Type updated.'],
    ['device_type.deactivated', 'Device Type deactivated.'],
  ]

  for (const [type] of events) {
    await repository.insertAuditEvent({
      type,
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
    })
  }

  assert.deepEqual(calls.map(({ values }) => [
    values[2],
    values[3],
    values[4],
    values[6],
  ]), events.map(([type, summary]) => [
    type,
    'device_type',
    requestId,
    summary,
  ]))
})

test('rejects invalid Role-change Audit data, extra Actor fields, and client-controlled labels', async () => {
  const { calls, client } = createClient()
  const repository = createAuditRepository(client, { makeId: () => auditId })

  for (const event of [
    {
      type: 'user.role_changed',
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
      previousRoleCode: 'owner',
      newRoleCode: 'viewer',
    },
    {
      type: 'user.role_changed',
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
      previousRoleCode: 'admin',
      newRoleCode: 'admin',
    },
    {
      type: 'user.created',
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
      previousRoleCode: 'admin',
      newRoleCode: 'viewer',
    },
    {
      type: 'user.created',
      actorUserId: userId,
      resourceId: requestId,
      requestId: null,
      actorLabel: 'client-controlled',
    },
    {
      type: 'user.created',
      actorUserId: null,
      resourceId: requestId,
      requestId: null,
    },
  ]) {
    await assert.rejects(repository.insertAuditEvent(event), TypeError)
  }

  assert.equal(calls.length, 0)
})
