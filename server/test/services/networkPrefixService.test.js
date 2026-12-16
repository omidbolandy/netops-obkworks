import assert from 'node:assert/strict'
import test from 'node:test'
import { createDatabase } from '../../src/database/connection.js'
import { createNetworkPrefixService } from '../../src/services/networkPrefixService.js'
import { writeAuditEvent } from '../../src/services/auditWriter.js'

const prefixId = '00000000-0000-4000-8000-000000000001'
const parentPrefixId = '00000000-0000-4000-8000-000000000002'
const siteId = '00000000-0000-4000-8000-000000000003'

function row(id = prefixId) {
  return {
    id,
    site_id: siteId,
    site_code: 'HEAD-OFFICE',
    site_display_name: 'Head Office',
    site_is_active: true,
    parent_prefix_id: parentPrefixId,
    parent_prefix_value: '10.0.0.0/8',
    prefix: '10.20.0.0/16',
    retired_at: null,
    description: 'Office network',
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-02T00:00:00Z'),
    internal_details: 'must not escape',
  }
}

test('lists schema-backed Prefix data and Site/parent summaries without normalizing CIDR', async () => {
  let transactionCount = 0
  const service = createNetworkPrefixService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [row()] } } })
    },
  })

  const result = await service.listNetworkPrefixes()
  assert.equal(transactionCount, 1)
  assert.equal(result.length, 1)
  assert.deepEqual(result[0], {
    id: prefixId,
    site: {
      id: siteId,
      code: 'HEAD-OFFICE',
      displayName: 'Head Office',
      isActive: true,
    },
    parentPrefix: {
      id: parentPrefixId,
      prefix: '10.0.0.0/8',
    },
    prefix: '10.20.0.0/16',
    retiredAt: null,
    description: 'Office network',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
  })
  assert.equal(result[0].prefix, '10.20.0.0/16')
  assert.equal(Object.hasOwn(result[0], 'status'), false)
  assert.equal(Object.hasOwn(result[0], 'internal_details'), false)
})

test('represents a root Prefix with no parent and preserves retired_at', async () => {
  const rootPrefix = {
    ...row(),
    parent_prefix_id: null,
    parent_prefix_value: null,
    prefix: '192.0.2.0/24',
    retired_at: new Date('2026-02-01T00:00:00Z'),
  }
  const service = createNetworkPrefixService({
    readOnlyTransaction: (operation) => operation({
      async query() { return { rows: [rootPrefix] } },
    }),
  })

  const result = await service.getNetworkPrefix(prefixId)
  assert.equal(result.parentPrefix, null)
  assert.equal(result.prefix, '192.0.2.0/24')
  assert.equal(result.retiredAt, rootPrefix.retired_at)
})

test('rejects invalid IDs before database access and reports unknown valid IDs', async () => {
  let transactionCount = 0
  const service = createNetworkPrefixService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [] } } })
    },
  })

  await assert.rejects(service.getNetworkPrefix('not-a-uuid'), {
    code: 'INVALID_NETWORK_PREFIX_ID',
    statusCode: 422,
  })
  assert.equal(transactionCount, 0)
  await assert.rejects(service.getNetworkPrefix(prefixId), {
    code: 'NETWORK_PREFIX_NOT_FOUND',
    statusCode: 404,
  })
  assert.equal(transactionCount, 1)
})

test('rejects missing Site or inconsistent parent relationship', async () => {
  for (const overrides of [
    { site_id: null, site_code: null, site_display_name: null },
    { parent_prefix_id: parentPrefixId, parent_prefix_value: null },
    { parent_prefix_id: null, parent_prefix_value: '10.0.0.0/8' },
  ]) {
    const service = createNetworkPrefixService({
      readOnlyTransaction: (operation) => operation({
        async query() { return { rows: [{ ...row(), ...overrides }] } },
      }),
    })
    await assert.rejects(service.listNetworkPrefixes(), {
      code: 'NETWORK_PREFIX_INTEGRITY_ERROR',
      statusCode: 500,
    })
  }
})

test('forwards only sanitized database errors', async () => {
  const service = createNetworkPrefixService({
    readOnlyTransaction: (operation) => operation({
      async query() { throw new Error('private database details') },
    }),
  })

  await assert.rejects(service.getNetworkPrefix(prefixId), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /private database details/)
    return true
  })
})

test('creates a canonical network address and writes the allowlisted Prefix Audit event', async () => {
  const createdId = '00000000-0000-4000-8000-000000000008'
  const statements = []
  const events = []
  let insertedValues
  const transaction = {
    async query(sql, values) {
      statements.push(sql)
      if (sql.includes('SELECT id, is_active') && sql.includes('FROM sites')) {
        return { rows: [{ id: siteId, is_active: true }] }
      }
      if (sql.startsWith('INSERT INTO network_prefixes')) {
        insertedValues = values
        return { rows: [{ id: createdId }] }
      }
      if (sql.includes('FROM network_prefixes AS network_prefix')) {
        return { rows: [{
          ...row(createdId),
          parent_prefix_id: null,
          parent_prefix_value: null,
          prefix: '10.20.0.0/16',
        }] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  }
  const service = createNetworkPrefixService({
    isTrustedActor: () => true,
    integrityTransaction: (operation) => operation(transaction),
    writeAudit: async (_transaction, event) => events.push(event),
    makePrefixId: () => createdId,
  })

  const result = await service.createNetworkPrefix({
    siteId,
    prefix: '10.20.1.1/16',
  }, { userId: '00000000-0000-4000-8000-000000000007', role: 'admin' })

  assert.equal(result.prefix, '10.20.0.0/16')
  assert.equal(insertedValues[3], '10.20.0.0/16')
  assert.deepEqual(events, [{
    type: 'network_prefix.created',
    actorUserId: '00000000-0000-4000-8000-000000000007',
    resourceId: createdId,
    requestId: null,
  }])
})

test('requires an active Site and valid current same-Site parent on Prefix Create', async () => {
  for (const [site, parent, expectedCode] of [
    [{ id: siteId, is_active: false }, null, 'SITE_INACTIVE'],
    [{ id: siteId, is_active: true }, null, 'PREFIX_PARENT_INVALID'],
    [{ id: siteId, is_active: true }, {
      id: parentPrefixId,
      prefix: '10.0.0.0/8',
      retired_at: new Date('2026-02-01T00:00:00Z'),
    }, 'PREFIX_ALREADY_RETIRED'],
  ]) {
    const statements = []
    const transaction = {
      async query(sql) {
        statements.push(sql)
        if (sql.includes('SELECT id, is_active') && sql.includes('FROM sites')) {
          return { rows: [site] }
        }
        if (sql.includes('SELECT id, prefix, retired_at')) return { rows: parent ? [parent] : [] }
        throw new Error(`Unexpected query: ${sql}`)
      },
    }
    let auditCalls = 0
    const service = createNetworkPrefixService({
      isTrustedActor: () => true,
      integrityTransaction: (operation) => operation(transaction),
      writeAudit: async () => { auditCalls += 1 },
    })

    await assert.rejects(service.createNetworkPrefix({
      siteId,
      prefix: '10.20.0.0/16',
      parentPrefixId,
    }, { userId: '00000000-0000-4000-8000-000000000007', role: 'admin' }), {
      code: expectedCode,
    })
    assert.equal(statements.some((sql) => sql.startsWith('INSERT INTO network_prefixes')), false)
    assert.equal(auditCalls, 0)
  }
})

test('does not mutate or Audit a no-op Prefix description Update', async () => {
  const statements = []
  const transaction = {
    async query(sql) {
      statements.push(sql)
      if (sql.includes('SELECT id, site_id, prefix, parent_prefix_id, retired_at, description')) {
        return {
          rows: [{
            id: prefixId,
            site_id: siteId,
            prefix: '10.20.0.0/16',
            parent_prefix_id: null,
            retired_at: null,
            description: null,
          }],
        }
      }
      if (sql.includes('FROM network_prefixes AS network_prefix')) {
        return { rows: [{
          ...row(prefixId),
          parent_prefix_id: null,
          parent_prefix_value: null,
          description: null,
        }] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  }
  let auditCalls = 0
  const service = createNetworkPrefixService({
    isTrustedActor: () => true,
    integrityTransaction: (operation) => operation(transaction),
    writeAudit: async () => { auditCalls += 1 },
  })

  await service.updateNetworkPrefix(prefixId, { description: null }, {
    userId: '00000000-0000-4000-8000-000000000007',
    role: 'network-engineer',
  })

  assert.equal(statements.some((sql) => sql.startsWith('UPDATE network_prefixes')), false)
  assert.equal(auditCalls, 0)
})

test('writes Prefix Update and Retire Audit against the affected Prefix', async () => {
  const updatedRow = {
    ...row(prefixId),
    parent_prefix_id: null,
    parent_prefix_value: null,
    description: 'Updated',
  }
  const updatedEvents = []
  const updateTransaction = {
    async query(sql) {
      if (sql.includes('SELECT id, site_id, prefix, parent_prefix_id, retired_at, description')) {
        return {
          rows: [{
            id: prefixId,
            site_id: siteId,
            prefix: '10.20.0.0/16',
            parent_prefix_id: null,
            retired_at: null,
            description: 'Old',
          }],
        }
      }
      if (sql.startsWith('UPDATE network_prefixes')) return { rows: [{ id: prefixId }] }
      if (sql.includes('FROM network_prefixes AS network_prefix')) return { rows: [updatedRow] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  }
  const updateService = createNetworkPrefixService({
    isTrustedActor: () => true,
    integrityTransaction: (operation) => operation(updateTransaction),
    writeAudit: async (_transaction, event) => updatedEvents.push(event),
  })

  await updateService.updateNetworkPrefix(prefixId, { description: 'Updated' }, {
    userId: '00000000-0000-4000-8000-000000000007',
    role: 'admin',
  })
  assert.deepEqual(updatedEvents.map(({ type, resourceId }) => [type, resourceId]), [
    ['network_prefix.updated', prefixId],
  ])

  const retiredEvents = []
  const retiredAt = new Date('2026-02-01T00:00:00Z')
  const retireTransaction = {
    async query(sql) {
      if (sql.includes('EXISTS (SELECT 1 FROM network_prefixes child')) {
        return {
          rows: [{
            id: prefixId,
            site_id: siteId,
            retired_at: null,
            has_children: false,
            has_ip_addresses: false,
          }],
        }
      }
      if (sql.startsWith('UPDATE network_prefixes')) return { rows: [{ id: prefixId }] }
      if (sql.includes('FROM network_prefixes AS network_prefix')) {
        return { rows: [{ ...row(prefixId), retired_at: retiredAt }] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  }
  const retireService = createNetworkPrefixService({
    isTrustedActor: () => true,
    integrityTransaction: (operation) => operation(retireTransaction),
    writeAudit: async (_transaction, event) => retiredEvents.push(event),
  })

  await retireService.retireNetworkPrefix(prefixId, {
    userId: '00000000-0000-4000-8000-000000000007',
    role: 'network-engineer',
  })
  assert.deepEqual(retiredEvents.map(({ type, resourceId }) => [type, resourceId]), [
    ['network_prefix.retired', prefixId],
  ])
})

test('blocks standalone Prefix retirement for active or retired children and dependent IP rows', async () => {
  for (const dependency of [
    { type: 'active child Prefix', has_children: true, has_ip_addresses: false },
    { type: 'retired child Prefix', has_children: true, has_ip_addresses: false },
    { type: 'dependent IP Address', has_children: false, has_ip_addresses: true },
  ]) {
    const statements = []
    const transaction = {
      async query(sql) {
        statements.push(sql)
        if (sql.includes('EXISTS (SELECT 1 FROM network_prefixes child')) {
          return {
            rows: [{
              id: prefixId,
              site_id: siteId,
              retired_at: null,
              has_children: dependency.has_children,
              has_ip_addresses: dependency.has_ip_addresses,
            }],
          }
        }
        throw new Error(`Unexpected query: ${sql}`)
      },
    }
    let auditCalls = 0
    const service = createNetworkPrefixService({
      isTrustedActor: () => true,
      integrityTransaction: (operation) => operation(transaction),
      writeAudit: async () => { auditCalls += 1 },
    })

    await assert.rejects(service.retireNetworkPrefix(prefixId, {
      userId: '00000000-0000-4000-8000-000000000007',
      role: 'admin',
    }), { code: 'PREFIX_HAS_DEPENDENCIES', statusCode: 409 })
    assert.equal(statements.some((sql) => sql.startsWith('UPDATE network_prefixes')), false)
    assert.equal(auditCalls, 0)
  }
})

test('maps deferred parent and unrelated-overlap constraints to sanitized conflicts', async () => {
  let mapCommitError
  const service = createNetworkPrefixService({
    isTrustedActor: () => true,
    integrityTransaction: async (_operation, options) => {
      mapCommitError = options.mapCommitError
    },
  })

  await service.createNetworkPrefix({ siteId, prefix: '10.20.0.0/16' }, {
    userId: '00000000-0000-4000-8000-000000000007',
    role: 'admin',
  })

  for (const [constraint, code] of [
    ['ck_network_prefix_parent_containment', 'PREFIX_PARENT_INVALID'],
    ['ck_network_prefix_unrelated_overlap', 'PREFIX_OVERLAP'],
  ]) {
    const mapped = mapCommitError({ code: '23514', constraint, message: 'private SQL detail' })
    assert.equal(mapped.code, code)
    assert.equal(mapped.statusCode, 409)
    assert.doesNotMatch(mapped.message, /private SQL detail/)
  }
})

test('rolls back a Prefix mutation when its allowlisted Audit insert fails', async () => {
  const createdId = '00000000-0000-4000-8000-000000000008'
  const calls = []
  const auditEvents = []
  const state = { prefixes: [] }
  let snapshot
  const client = {
    async query(sql, values) {
      calls.push({ sql, values })
      if (sql === 'BEGIN') {
        snapshot = structuredClone(state)
        return { rows: [] }
      }
      if (sql === 'ROLLBACK') {
        Object.assign(state, snapshot)
        return { rows: [] }
      }
      if (sql === 'COMMIT') return { rows: [] }
      if (sql.startsWith('SET TRANSACTION')) return { rows: [] }
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
      if (sql.includes('SELECT id, is_active') && sql.includes('FROM sites')) {
        return { rows: [{ id: siteId, is_active: true }] }
      }
      if (sql.startsWith('INSERT INTO network_prefixes')) {
        state.prefixes.push({ id: values[0], site_id: values[1] })
        return { rows: [{ id: createdId }] }
      }
      if (sql.includes('FROM network_prefixes AS network_prefix')) {
        return {
          rows: [{
            ...row(createdId),
            parent_prefix_id: null,
            parent_prefix_value: null,
            prefix: '10.20.0.0/16',
          }],
        }
      }
      if (sql.includes('INSERT INTO public.audit_logs')) {
        throw new Error('test Audit write failure')
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
    release() {
      calls.push({ sql: 'release' })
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
  const service = createNetworkPrefixService({
    integrityTransaction: database.withIntegrityTransaction,
    writeAudit: async (transaction, event) => {
      auditEvents.push(event)
      await writeAuditEvent(transaction, event)
    },
    isTrustedActor: () => true,
    makePrefixId: () => createdId,
  })

  await assert.rejects(service.createNetworkPrefix({
    siteId,
    prefix: '10.20.0.0/16',
  }, { userId: '00000000-0000-4000-8000-000000000007', role: 'admin' }), {
    code: 'DATABASE_OPERATION_FAILED',
    statusCode: 500,
  })

  assert.deepEqual(state.prefixes, [])
  assert.ok(calls.some(({ sql }) => sql.includes('pg_advisory_xact_lock')))
  assert.ok(calls.some(({ sql }) => sql.includes('INSERT INTO public.audit_logs')))
  assert.equal(calls.some(({ sql }) => sql === 'COMMIT'), false)
  assert.equal(calls.some(({ sql }) => sql === 'ROLLBACK'), true)
  assert.deepEqual(auditEvents.map(({ type, resourceId }) => [type, resourceId]), [
    ['network_prefix.created', createdId],
  ])
  assert.equal(Object.hasOwn(auditEvents[0], 'summary'), false)
})

test('rejects replacements that cannot contain any active or retired direct child before mutation or Audit', async () => {
  for (const retiredAt of [null, new Date('2026-02-01T00:00:00Z')]) {
    const statements = []
    let auditCalls = 0
    const transaction = {
      async query(sql) {
        statements.push(sql)
        if (sql.includes('SELECT id, site_id, prefix, parent_prefix_id, retired_at, description')) {
          return {
            rows: [{
              id: prefixId,
              site_id: siteId,
              prefix: '10.0.0.0/8',
              parent_prefix_id: null,
              retired_at: null,
              description: null,
            }],
          }
        }
        if (sql.includes('SELECT id, site_id, prefix, retired_at')) {
          return {
            rows: [{
              id: '00000000-0000-4000-8000-000000000009',
              site_id: siteId,
              prefix: '10.20.0.0/16',
              retired_at: retiredAt,
            }],
          }
        }
        throw new Error(`Unexpected query: ${sql}`)
      },
    }
    const service = createNetworkPrefixService({
      isTrustedActor: () => true,
      integrityTransaction: (operation) => operation(transaction),
      writeAudit: async () => { auditCalls += 1 },
    })

    await assert.rejects(service.replaceNetworkPrefix(prefixId, {
      prefix: '192.0.2.0/24',
    }, { userId: '00000000-0000-4000-8000-000000000007', role: 'admin' }), {
      code: 'PREFIX_PARENT_INVALID',
      statusCode: 409,
    })
    assert.equal(statements.some((sql) => sql.startsWith('INSERT INTO network_prefixes')), false)
    assert.equal(statements.some((sql) => sql.startsWith('UPDATE')), false)
    assert.equal(auditCalls, 0)
  }
})

test('transfers active and retired direct children without changing child history or descendant parents', async () => {
  const replacementId = '00000000-0000-4000-8000-000000000008'
  const activeChildId = '00000000-0000-4000-8000-000000000009'
  const retiredChildId = '00000000-0000-4000-8000-000000000010'
  const descendantId = '00000000-0000-4000-8000-000000000011'
  const retiredAt = new Date('2026-02-01T00:00:00Z')
  const originalUpdatedAt = new Date('2026-01-03T00:00:00Z')
  const initialState = {
    prefixes: [
      {
        id: prefixId,
        site_id: siteId,
        parent_prefix_id: null,
        prefix: '10.0.0.0/8',
        retired_at: null,
        description: 'Original',
        created_at: new Date('2026-01-01T00:00:00Z'),
        updated_at: originalUpdatedAt,
        marker: 'original marker',
      },
      {
        id: activeChildId,
        site_id: siteId,
        parent_prefix_id: prefixId,
        prefix: '10.20.0.0/17',
        retired_at: null,
        description: 'Active child',
        created_at: new Date('2026-01-04T00:00:00Z'),
        updated_at: originalUpdatedAt,
        marker: 'active marker',
      },
      {
        id: retiredChildId,
        site_id: siteId,
        parent_prefix_id: prefixId,
        prefix: '10.20.128.0/17',
        retired_at: retiredAt,
        description: 'Retired child',
        created_at: new Date('2026-01-05T00:00:00Z'),
        updated_at: originalUpdatedAt,
        marker: 'retired marker',
      },
      {
        id: descendantId,
        site_id: siteId,
        parent_prefix_id: retiredChildId,
        prefix: '10.20.128.0/18',
        retired_at: retiredAt,
        description: 'Retired descendant',
        created_at: new Date('2026-01-06T00:00:00Z'),
        updated_at: originalUpdatedAt,
        marker: 'descendant marker',
      },
    ],
    addresses: [],
  }
  const state = structuredClone(initialState)
  const calls = []
  const events = []
  const transaction = {
    async query(sql, values = []) {
      calls.push({ sql, values })
      if (sql.includes('SELECT id, site_id, prefix, parent_prefix_id, retired_at, description')) {
        const current = state.prefixes.find(({ id }) => id === values[0])
        return { rows: current ? [{ ...current }] : [] }
      }
      if (sql.includes('SELECT id, site_id, prefix, retired_at')) {
        return {
          rows: state.prefixes
            .filter(({ site_id, parent_prefix_id }) => site_id === values[0] && parent_prefix_id === values[1])
            .map(({ id, site_id, prefix, retired_at }) => ({ id, site_id, prefix, retired_at })),
        }
      }
      if (sql.startsWith('INSERT INTO network_prefixes')) {
        state.prefixes.push({
          id: values[0],
          site_id: values[1],
          parent_prefix_id: values[2],
          prefix: values[3],
          retired_at: null,
          description: values[4],
          created_at: new Date('2026-02-02T00:00:00Z'),
          updated_at: new Date('2026-02-02T00:00:00Z'),
        })
        return { rows: [{ id: replacementId }] }
      }
      if (sql.includes('SET parent_prefix_id = $1')) {
        for (const child of state.prefixes) {
          if (child.site_id === values[1] && child.parent_prefix_id === values[2]) {
            child.parent_prefix_id = values[0]
          }
        }
        return { rows: [] }
      }
      if (sql.startsWith('UPDATE ip_addresses')) return { rows: [] }
      if (sql.includes('SET retired_at = CURRENT_TIMESTAMP')) {
        const original = state.prefixes.find(({ id }) => id === values[0])
        original.retired_at = new Date('2026-02-02T00:00:00Z')
        return { rows: [{ id: original.id }] }
      }
      if (sql.includes('FROM network_prefixes AS network_prefix')) {
        const current = state.prefixes.find(({ id }) => id === values[0])
        return {
          rows: [{
            ...row(current.id),
            site_id: current.site_id,
            parent_prefix_id: current.parent_prefix_id,
            parent_prefix_value: current.parent_prefix_id === null ? null : '10.0.0.0/8',
            prefix: current.prefix,
            retired_at: current.retired_at,
            description: current.description,
            created_at: current.created_at,
            updated_at: current.updated_at,
          }],
        }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  }
  const service = createNetworkPrefixService({
    isTrustedActor: () => true,
    integrityTransaction: (operation) => operation(transaction),
    writeAudit: async (_transaction, event) => events.push(event),
    makePrefixId: () => replacementId,
  })

  await service.replaceNetworkPrefix(prefixId, {
    prefix: '10.0.0.0/8',
  }, { userId: '00000000-0000-4000-8000-000000000007', role: 'admin' })

  const activeChild = state.prefixes.find(({ id }) => id === activeChildId)
  const retiredChild = state.prefixes.find(({ id }) => id === retiredChildId)
  const descendant = state.prefixes.find(({ id }) => id === descendantId)
  assert.equal(activeChild.parent_prefix_id, replacementId)
  assert.equal(activeChild.site_id, siteId)
  assert.equal(activeChild.prefix, '10.20.0.0/17')
  assert.equal(activeChild.description, 'Active child')
  assert.equal(activeChild.created_at.getTime(), initialState.prefixes[1].created_at.getTime())
  assert.equal(activeChild.updated_at.getTime(), originalUpdatedAt.getTime())
  assert.equal(activeChild.marker, 'active marker')
  assert.equal(retiredChild.parent_prefix_id, replacementId)
  assert.equal(retiredChild.retired_at.getTime(), retiredAt.getTime())
  assert.equal(retiredChild.updated_at.getTime(), originalUpdatedAt.getTime())
  assert.equal(retiredChild.site_id, siteId)
  assert.equal(retiredChild.prefix, '10.20.128.0/17')
  assert.equal(retiredChild.description, 'Retired child')
  assert.equal(
    retiredChild.created_at.getTime(),
    initialState.prefixes[2].created_at.getTime(),
  )
  assert.equal(retiredChild.marker, 'retired marker')
  assert.equal(descendant.parent_prefix_id, retiredChildId)
  assert.equal(descendant.retired_at.getTime(), retiredAt.getTime())
  assert.equal(state.prefixes.find(({ id }) => id === prefixId).retired_at instanceof Date, true)
  assert.ok(calls.findIndex(({ sql }) => sql.includes('SET parent_prefix_id = $1'))
    < calls.findIndex(({ sql }) => sql.startsWith('UPDATE ip_addresses')))
  assert.ok(calls.findIndex(({ sql }) => sql.startsWith('UPDATE ip_addresses'))
    < calls.findIndex(({ sql }) => sql.includes('SET retired_at = CURRENT_TIMESTAMP')))
  assert.deepEqual(events.map(({ type, resourceId }) => [type, resourceId]), [
    ['network_prefix.replaced', prefixId],
  ])
})

test('rolls back replacement, child transfer, and IP transfer together when Audit fails', async () => {
  const replacementId = '00000000-0000-4000-8000-000000000008'
  const childId = '00000000-0000-4000-8000-000000000009'
  const ipId = '00000000-0000-4000-8000-000000000010'
  const calls = []
  const auditEvents = []
  const initialState = {
    prefixes: [
      { id: prefixId, parent_prefix_id: null, prefix: '10.0.0.0/8', retired_at: null },
      { id: childId, site_id: siteId, parent_prefix_id: prefixId, prefix: '10.20.0.0/17', retired_at: null },
      {
        id: '00000000-0000-4000-8000-000000000011',
        site_id: siteId,
        parent_prefix_id: prefixId,
        prefix: '10.20.128.0/17',
        retired_at: new Date('2026-02-01T00:00:00Z'),
      },
    ],
    addresses: [{ id: ipId, prefix_id: prefixId }],
  }
  const state = structuredClone(initialState)
  let snapshot
  const client = {
    async query(sql, values) {
      calls.push({ sql, values })
      if (sql === 'BEGIN') {
        snapshot = structuredClone(state)
        return { rows: [] }
      }
      if (sql === 'ROLLBACK') {
        Object.assign(state, snapshot)
        return { rows: [] }
      }
      if (sql === 'COMMIT') return { rows: [] }
      if (sql.startsWith('SET TRANSACTION')) return { rows: [] }
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [] }
      if (sql.includes('SELECT id, site_id, prefix, parent_prefix_id, retired_at, description')) {
        const original = state.prefixes.find(({ id }) => id === prefixId)
        return { rows: [{ ...original, site_id: siteId, description: null }] }
      }
      if (sql.includes('SELECT id, site_id, prefix, retired_at')) {
        return {
          rows: state.prefixes
            .filter(({ site_id, parent_prefix_id }) => site_id === values[0] && parent_prefix_id === values[1])
            .map(({ id, site_id, prefix, retired_at }) => ({ id, site_id, prefix, retired_at })),
        }
      }
      if (sql.startsWith('INSERT INTO network_prefixes')) {
        state.prefixes.push({
          id: values[0],
          parent_prefix_id: values[2],
          prefix: values[3],
          retired_at: null,
        })
        return { rows: [{ id: replacementId }] }
      }
      if (sql.includes('SET parent_prefix_id = $1')) {
        for (const prefix of state.prefixes) {
          if (prefix.parent_prefix_id === prefixId) {
            prefix.parent_prefix_id = values[0]
          }
        }
        return { rows: [] }
      }
      if (sql.startsWith('UPDATE ip_addresses')) {
        for (const address of state.addresses) {
          if (address.prefix_id === values[2]) address.prefix_id = values[0]
        }
        return { rows: [] }
      }
      if (sql.includes('SET retired_at = CURRENT_TIMESTAMP')) {
        const original = state.prefixes.find(({ id }) => id === values[0])
        original.retired_at = new Date('2026-02-01T00:00:00Z')
        return { rows: [{ id: values[0] }] }
      }
      if (sql.includes('FROM network_prefixes AS network_prefix')) {
        const selected = state.prefixes.find(({ id }) => id === values[0])
        return {
          rows: [{
            ...row(selected.id),
            parent_prefix_id: selected.parent_prefix_id,
            parent_prefix_value: selected.parent_prefix_id ? '10.0.0.0/8' : null,
            prefix: selected.prefix,
            retired_at: selected.retired_at,
          }],
        }
      }
      if (sql.includes('INSERT INTO public.audit_logs')) throw new Error('test Audit failure')
      throw new Error(`Unexpected query: ${sql}`)
    },
    release() {
      calls.push({ sql: 'release' })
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
  const service = createNetworkPrefixService({
    integrityTransaction: database.withIntegrityTransaction,
    writeAudit: async (transaction, event) => {
      auditEvents.push(event)
      await writeAuditEvent(transaction, event)
    },
    isTrustedActor: () => true,
    makePrefixId: () => replacementId,
  })

  await assert.rejects(service.replaceNetworkPrefix(prefixId, {
    prefix: '10.20.0.0/16',
  }, { userId: '00000000-0000-4000-8000-000000000007', role: 'admin' }), {
    code: 'DATABASE_OPERATION_FAILED',
    statusCode: 500,
  })

  assert.deepEqual(state, initialState)
  assert.ok(calls.some(({ sql }) => sql.includes('SET parent_prefix_id = $1')))
  assert.ok(calls.some(({ sql }) => sql.startsWith('UPDATE ip_addresses')))
  assert.ok(calls.some(({ sql }) => sql.includes('SET retired_at = CURRENT_TIMESTAMP')))
  assert.ok(calls.some(({ sql }) => sql.includes('INSERT INTO public.audit_logs')))
  assert.equal(calls.some(({ sql }) => sql === 'COMMIT'), false)
  assert.equal(calls.some(({ sql }) => sql === 'ROLLBACK'), true)
  assert.deepEqual(auditEvents.map(({ type, resourceId }) => [type, resourceId]), [
    ['network_prefix.replaced', prefixId],
  ])
  assert.equal(Object.hasOwn(auditEvents[0], 'summary'), false)
})
