import assert from 'node:assert/strict'
import test from 'node:test'
import { createSiteService } from '../../src/services/siteService.js'

const siteId = '00000000-0000-4000-8000-000000000001'

function row(id = siteId) {
  return {
    id,
    code: 'HEAD-OFFICE',
    display_name: 'Head Office',
    address: 'Example address',
    timezone: 'Asia/Tehran',
    site_type: 'office',
    is_active: true,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-01-02T00:00:00Z'),
    internal_details: 'must not escape',
    dependent_devices: [{ id: 'hidden' }],
  }
}

test('lists safe Site values through one read-only transaction', async () => {
  let transactionCount = 0
  const transaction = {
    async query() { return { rows: [row()] } },
  }
  const service = createSiteService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation(transaction)
    },
  })

  const result = await service.listSites()
  assert.equal(transactionCount, 1)
  assert.equal(result.length, 1)
  assert.deepEqual(Object.keys(result[0]), [
    'id',
    'code',
    'displayName',
    'address',
    'timezone',
    'siteType',
    'isActive',
    'createdAt',
    'updatedAt',
  ])
  assert.equal(result[0].code, 'HEAD-OFFICE')
  assert.equal(Object.hasOwn(result[0], 'internal_details'), false)
  assert.equal(Object.hasOwn(result[0], 'dependent_devices'), false)
})

test('returns a safe Site detail record', async () => {
  const service = createSiteService({
    readOnlyTransaction: (operation) => operation({
      async query() { return { rows: [row()] } },
    }),
  })

  assert.deepEqual(await service.getSite(siteId), {
    id: siteId,
    code: 'HEAD-OFFICE',
    displayName: 'Head Office',
    address: 'Example address',
    timezone: 'Asia/Tehran',
    siteType: 'office',
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
  })
})

test('rejects invalid IDs before database access and reports unknown valid IDs', async () => {
  let transactionCount = 0
  const service = createSiteService({
    readOnlyTransaction: async (operation) => {
      transactionCount += 1
      return operation({ async query() { return { rows: [] } } })
    },
  })

  await assert.rejects(service.getSite('not-a-uuid'), {
    code: 'INVALID_SITE_ID',
    statusCode: 422,
  })
  assert.equal(transactionCount, 0)
  await assert.rejects(service.getSite(siteId), {
    code: 'SITE_NOT_FOUND',
    statusCode: 404,
  })
  assert.equal(transactionCount, 1)
})

test('forwards only sanitized database errors', async () => {
  const service = createSiteService({
    readOnlyTransaction: (operation) => operation({
      async query() { throw new Error('private database details') },
    }),
  })

  await assert.rejects(service.getSite(siteId), (error) => {
    assert.equal(error.code, 'DATABASE_OPERATION_FAILED')
    assert.doesNotMatch(error.message, /private database details/)
    return true
  })
})
