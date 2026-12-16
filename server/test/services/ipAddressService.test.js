import assert from 'node:assert/strict'
import test from 'node:test'
import { createIpAddressService } from '../../src/services/ipAddressService.js'

const ipAddressId = '00000000-0000-4000-8000-000000000001'
const siteId = '00000000-0000-4000-8000-000000000002'
const prefixId = '00000000-0000-4000-8000-000000000003'
const assignmentId = '00000000-0000-4000-8000-000000000004'
const interfaceId = '00000000-0000-4000-8000-000000000005'
const deviceId = '00000000-0000-4000-8000-000000000006'
const assignedAt = new Date('2026-01-01T00:00:00Z')

function assignment(overrides = {}) {
  return {
    id: assignmentId,
    assignedAt: assignedAt.toISOString(),
    releasedAt: null,
    interface: {
      id: interfaceId,
      name: 'Ethernet-1',
      administrativeStatus: 'enabled',
      device: {
        id: deviceId,
        name: 'edge-switch',
        hostname: 'edge-01',
        status: 'active',
      },
    },
    ...overrides,
  }
}

function row(overrides = {}) {
  return {
    id: ipAddressId,
    site_id: siteId,
    site_code: 'HEAD-OFFICE',
    site_display_name: 'Head Office',
    site_is_active: true,
    prefix_id: prefixId,
    prefix_value: '192.0.2.0/24',
    prefix_retired_at: null,
    address: '192.0.2.10/32',
    description: 'Gateway',
    created_at: assignedAt,
    updated_at: assignedAt,
    assignments: [assignment()],
    internal_details: 'must not escape',
    ...overrides,
  }
}

test('returns stored address and safe Site, Prefix, and current Assignment relationships', async () => {
  let transactionCount = 0
  const service = createIpAddressService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [row()] } } })
    },
  })

  const result = await service.listIpAddresses()
  assert.equal(transactionCount, 1)
  assert.equal(result.length, 1)
  assert.deepEqual(result[0], {
    id: ipAddressId,
    site: {
      id: siteId,
      code: 'HEAD-OFFICE',
      displayName: 'Head Office',
      isActive: true,
    },
    networkPrefix: {
      id: prefixId,
      prefix: '192.0.2.0/24',
    },
    address: '192.0.2.10/32',
    description: 'Gateway',
    createdAt: assignedAt,
    updatedAt: assignedAt,
    assignments: [{
      id: assignmentId,
      assignedAt,
      releasedAt: null,
      interface: {
        id: interfaceId,
        name: 'Ethernet-1',
        administrativeStatus: 'enabled',
        device: {
          id: deviceId,
          name: 'edge-switch',
          hostname: 'edge-01',
          status: 'active',
        },
      },
    }],
  })
  assert.equal(result[0].address, '192.0.2.10/32')
  assert.equal(result[0].assignments[0].releasedAt, null)
  assert.equal(Object.hasOwn(result[0].assignments[0], 'isCurrent'), false)
  assert.equal(Object.hasOwn(result[0], 'internal_details'), false)
})

test('preserves released Assignments as history and supports addresses without assignments', async () => {
  const releasedAt = new Date('2026-02-01T00:00:00Z')
  const historic = assignment({ releasedAt: releasedAt.toISOString() })
  const service = createIpAddressService({
    readOnlyTransaction: (operation) => operation({
      async query() {
        return {
          rows: [
            row({ assignments: [historic] }),
            row({
              id: '00000000-0000-4000-8000-000000000007',
              address: '2001:db8::1/128',
              assignments: [],
            }),
          ],
        }
      },
    }),
  })

  const result = await service.listIpAddresses()
  assert.deepEqual(result[0].assignments[0].releasedAt, releasedAt)
  assert.deepEqual(result[1].assignments, [])
  assert.equal(result[1].address, '2001:db8::1/128')
})

test('rejects invalid IDs before database access and reports unknown valid IDs', async () => {
  let transactionCount = 0
  const service = createIpAddressService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [] } } })
    },
  })

  await assert.rejects(service.getIpAddress('not-a-uuid'), {
    code: 'INVALID_IP_ADDRESS_ID',
    statusCode: 422,
  })
  assert.equal(transactionCount, 0)
  await assert.rejects(service.getIpAddress(ipAddressId), {
    code: 'IP_ADDRESS_NOT_FOUND',
    statusCode: 404,
  })
  assert.equal(transactionCount, 1)
})

test('rejects missing or inconsistent Site, Prefix, Interface, Device, and assignment data', async () => {
  const invalidRows = [
    row({ site_id: null, site_code: null, site_display_name: null }),
    row({ prefix_id: null, prefix_value: null }),
    row({ prefix_retired_at: new Date('2026-02-01T00:00:00Z') }),
    row({ assignments: [assignment({ interface: null })] }),
    row({
      assignments: [assignment({
        interface: { ...assignment().interface, device: null },
      })],
    }),
    row({ assignments: [assignment({ assignedAt: 'not-a-timestamp' })] }),
  ]

  for (const invalidRow of invalidRows) {
    const service = createIpAddressService({
      readOnlyTransaction: (operation) => operation({
        async query() { return { rows: [invalidRow] } },
      }),
    })
    await assert.rejects(service.listIpAddresses(), {
      code: 'IP_ADDRESS_INTEGRITY_ERROR',
      statusCode: 500,
    })
  }
})

test('forwards only sanitized database errors', async () => {
  const service = createIpAddressService({
    readOnlyTransaction: (operation) => operation({
      async query() { throw new Error('private database details') },
    }),
  })

  await assert.rejects(service.getIpAddress(ipAddressId), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /private database details/)
    return true
  })
})

test('creates a canonical host address using Prefix-derived Site and emits Audit', async () => {
  const createdId = '00000000-0000-4000-8000-000000000008'
  let insertedValues
  const events = []
  const transaction = {
    async query(sql, values) {
      if (sql.includes('SELECT p.id, p.site_id, p.prefix')) {
        return {
          rows: [{
            id: prefixId,
            site_id: siteId,
            prefix: '2001:db8::/64',
            retired_at: null,
            site_is_active: true,
          }],
        }
      }
      if (sql.includes('SELECT id, site_id, address') && sql.includes('FROM ip_addresses')) {
        return { rows: [] }
      }
      if (sql.startsWith('INSERT INTO ip_addresses')) {
        insertedValues = values
        return { rows: [{ id: createdId }] }
      }
      if (sql.includes('FROM ip_addresses AS ip_address')) {
        return { rows: [row({
          id: createdId,
          address: '2001:db8::1/128',
          assignments: [],
        })] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  }
  const service = createIpAddressService({
    isTrustedActor: () => true,
    integrityTransaction: (operation) => operation(transaction),
    writeAudit: async (_transaction, event) => events.push(event),
    makeIpAddressId: () => createdId,
  })

  const result = await service.createIpAddress({
    prefixId,
    address: '2001:0db8:0:0:0:0:0:1',
  }, { userId: '00000000-0000-4000-8000-000000000007', role: 'admin' })

  assert.equal(insertedValues[1], siteId)
  assert.equal(insertedValues[3], '2001:db8::1')
  assert.equal(result.address, '2001:db8::1/128')
  assert.equal(events[0].type, 'ip_address.created')
  assert.equal(events[0].resourceId, createdId)
})

test('requires a current Prefix on an active Site and enforces Site-scoped uniqueness', async () => {
  const cases = [
    { prefix: { site_is_active: false, retired_at: null }, expectedCode: 'SITE_INACTIVE' },
    { prefix: { site_is_active: true, retired_at: new Date('2026-02-01T00:00:00Z') }, expectedCode: 'PREFIX_ALREADY_RETIRED' },
    { prefix: { site_is_active: true, retired_at: null }, existing: true, expectedCode: 'IP_ADDRESS_ALREADY_EXISTS' },
  ]

  for (const scenario of cases) {
    const statements = []
    const transaction = {
      async query(sql) {
        statements.push(sql)
        if (sql.includes('SELECT p.id, p.site_id, p.prefix')) {
          return {
            rows: [{
              id: prefixId,
              site_id: siteId,
              prefix: '192.0.2.0/24',
              retired_at: scenario.prefix.retired_at,
              site_is_active: scenario.prefix.site_is_active,
            }],
          }
        }
        if (sql.includes('SELECT id, site_id, address') && sql.includes('FROM ip_addresses')) {
          return { rows: scenario.existing ? [{ id: ipAddressId }] : [] }
        }
        throw new Error(`Unexpected query: ${sql}`)
      },
    }
    let auditCalls = 0
    const service = createIpAddressService({
      isTrustedActor: () => true,
      integrityTransaction: (operation) => operation(transaction),
      writeAudit: async () => { auditCalls += 1 },
    })

    await assert.rejects(service.createIpAddress({ prefixId, address: '192.0.2.10' }, {
      userId: '00000000-0000-4000-8000-000000000007',
      role: 'admin',
    }), { code: scenario.expectedCode })
    assert.equal(statements.some((sql) => sql.startsWith('INSERT INTO ip_addresses')), false)
    assert.equal(auditCalls, 0)
  }
})

test('does not mutate or Audit a no-op IP Address description Update', async () => {
  const statements = []
  const transaction = {
    async query(sql) {
      statements.push(sql)
      if (sql.includes('SELECT id, site_id, prefix_id, address, description')) {
        return {
          rows: [{
            id: ipAddressId,
            site_id: siteId,
            prefix_id: prefixId,
            address: '192.0.2.10/32',
            description: 'Gateway',
          }],
        }
      }
      if (sql.includes('FROM ip_addresses AS ip_address')) return { rows: [row()] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  }
  let auditCalls = 0
  const service = createIpAddressService({
    isTrustedActor: () => true,
    integrityTransaction: (operation) => operation(transaction),
    writeAudit: async () => { auditCalls += 1 },
  })

  await service.updateIpAddress(ipAddressId, { description: 'Gateway' }, {
    userId: '00000000-0000-4000-8000-000000000007',
    role: 'network-engineer',
  })

  assert.equal(statements.some((sql) => sql.startsWith('UPDATE ip_addresses')), false)
  assert.equal(auditCalls, 0)
})

test('writes IP Address Update Audit against the affected immutable identity', async () => {
  const transaction = {
    async query(sql) {
      if (sql.includes('SELECT id, site_id, prefix_id, address, description')) {
        return {
          rows: [{
            id: ipAddressId,
            site_id: siteId,
            prefix_id: prefixId,
            address: '192.0.2.10/32',
            description: 'Old',
          }],
        }
      }
      if (sql.startsWith('UPDATE ip_addresses')) return { rows: [{ id: ipAddressId }] }
      if (sql.includes('FROM ip_addresses AS ip_address')) return { rows: [row({ description: 'Updated' })] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  }
  const events = []
  const service = createIpAddressService({
    isTrustedActor: () => true,
    integrityTransaction: (operation) => operation(transaction),
    writeAudit: async (_transaction, event) => events.push(event),
  })

  const result = await service.updateIpAddress(ipAddressId, { description: 'Updated' }, {
    userId: '00000000-0000-4000-8000-000000000007',
    role: 'network-engineer',
  })

  assert.equal(result.address, '192.0.2.10/32')
  assert.deepEqual(events.map(({ type, resourceId }) => [type, resourceId]), [
    ['ip_address.updated', ipAddressId],
  ])
})

test('maps deferred containment and uniqueness failures to sanitized IP Address conflicts', async () => {
  let mapCommitError
  const service = createIpAddressService({
    isTrustedActor: () => true,
    integrityTransaction: async (_operation, options) => {
      mapCommitError = options.mapCommitError
    },
  })

  await service.createIpAddress({ prefixId, address: '192.0.2.10' }, {
    userId: '00000000-0000-4000-8000-000000000007',
    role: 'admin',
  })

  for (const [error, code] of [
    [{ code: '23514', constraint: 'ck_ip_address_current_prefix_containment' }, 'IP_ADDRESS_OUTSIDE_PREFIX'],
    [{ code: '23505', constraint: 'uq_ip_addresses_site_address' }, 'IP_ADDRESS_ALREADY_EXISTS'],
  ]) {
    const mapped = mapCommitError({ ...error, message: 'private SQL detail' })
    assert.equal(mapped.code, code)
    assert.equal(mapped.statusCode, 409)
    assert.doesNotMatch(mapped.message, /private SQL detail/)
  }
})
