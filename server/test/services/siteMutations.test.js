import assert from 'node:assert/strict'
import test from 'node:test'
import { createDatabase } from '../../src/database/connection.js'
import { createSiteService } from '../../src/services/siteService.js'

const adminId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000002'
const siteId = '00000000-0000-4000-8000-000000000003'
const createdSiteId = '00000000-0000-4000-8000-000000000004'
const admin = Object.freeze({ userId: adminId, role: 'admin' })
const engineer = Object.freeze({ userId: adminId, role: 'network-engineer' })
const viewer = Object.freeze({ userId: adminId, role: 'viewer' })

function existingSite(overrides = {}) {
  return {
    id: siteId,
    code: 'HEAD-OFFICE',
    display_name: 'Head Office',
    address: 'Example address',
    timezone: 'Asia/Tehran',
    site_type: 'office',
    is_active: true,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  }
}

function createHarness({
  sites = [existingSite()],
  dependencies = [{ kind: 'device', site_id: siteId }],
  failAuditAction = null,
} = {}) {
  const state = {
    sites: structuredClone(sites),
    dependencies: structuredClone(dependencies),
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
      if (text.startsWith('INSERT INTO sites')) {
        const [id, code, displayName, address, timezone, siteType] = values
        if (state.sites.some((item) => item.code === code)) return { rows: [] }
        const created = existingSite({
          id,
          code,
          display_name: displayName,
          address,
          timezone,
          site_type: siteType,
          created_at: new Date(),
          updated_at: new Date(),
        })
        state.sites.push(created)
        return { rows: [structuredClone(created)] }
      }
      if (text.startsWith('UPDATE sites') && text.includes('SET display_name')) {
        const [displayName, id] = values
        const item = state.sites.find((entry) => entry.id === id)
        if (!item || item.display_name === displayName) return { rows: [] }
        item.display_name = displayName
        item.updated_at = new Date()
        return { rows: [structuredClone(item)] }
      }
      if (text.startsWith('UPDATE sites') && text.includes('SET is_active = false')) {
        const [id] = values
        const item = state.sites.find((entry) => entry.id === id && entry.is_active)
        if (!item) return { rows: [] }
        item.is_active = false
        item.updated_at = new Date()
        return { rows: [structuredClone(item)] }
      }
      if (text.startsWith('SELECT') && text.includes('FROM sites')) {
        const item = state.sites.find((entry) => entry.id === values[0])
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
  const service = createSiteService({
    readOnlyTransaction: database.withReadOnlyTransaction,
    integrityTransaction: database.withIntegrityTransaction,
    isTrustedActor: (context) => trustedActors.has(context),
    makeSiteId: () => createdSiteId,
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

test('creates a Site with optional metadata left null and audits atomically', async () => {
  const harness = createHarness()
  const created = await harness.service.createSite({
    code: 'BRANCH-1',
    displayName: 'Branch One',
  }, engineer, requestId)

  assert.equal(created.id, createdSiteId)
  assert.equal(created.code, 'BRANCH-1')
  assert.equal(created.address, null)
  assert.equal(created.timezone, null)
  assert.equal(created.siteType, null)
  assert.deepEqual(harness.state.audits, [{
    actorUserId: adminId,
    action: 'site.created',
    resourceType: 'site',
    resourceId: createdSiteId,
    requestId,
    summary: 'Site created.',
  }])
  assert.equal(harness.transactionCount, 1)
  assert.deepEqual(harness.calls.slice(0, 3).map(({ text }) => text), [
    'BEGIN',
    'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
    'SELECT pg_advisory_xact_lock($1, $2)',
  ])
})

test('passes explicit optional metadata without modifying the Site code', async () => {
  const harness = createHarness()
  const created = await harness.service.createSite({
    code: 'Branch-X',
    displayName: ' Branch X ',
    address: 'Address',
    timezone: 'Zone',
    siteType: 'branch',
  }, admin)

  assert.equal(created.code, 'Branch-X')
  assert.equal(created.displayName, 'Branch X')
  assert.deepEqual(harness.calls.find(({ text }) => text.startsWith('INSERT INTO sites')).values, [
    createdSiteId,
    'Branch-X',
    'Branch X',
    'Address',
    'Zone',
    'branch',
  ])
  assert.equal(harness.state.audits[0].requestId, null)
})

test('updates the approved mutable display name and audits an actual change', async () => {
  const harness = createHarness()
  const updated = await harness.service.updateSite(siteId, { displayName: 'HQ' }, engineer, requestId)

  assert.equal(updated.displayName, 'HQ')
  assert.equal(updated.code, 'HEAD-OFFICE')
  assert.equal(harness.state.audits[0].action, 'site.updated')
  assert.equal(harness.state.audits[0].resourceType, 'site')
  assert.equal(harness.state.audits[0].resourceId, siteId)
  assert.equal(harness.state.audits[0].requestId, requestId)
})

test('does not audit unchanged Update or Deactivate and repeats Deactivate idempotently', async () => {
  const harness = createHarness({ sites: [existingSite({ is_active: false })] })
  const unchanged = await harness.service.updateSite(siteId, { displayName: 'Head Office' }, admin)
  const first = await harness.service.deactivateSite(siteId, admin)
  const second = await harness.service.deactivateSite(siteId, admin)

  assert.equal(unchanged.displayName, 'Head Office')
  assert.equal(first.isActive, false)
  assert.equal(second.isActive, false)
  assert.equal(harness.state.sites.length, 1)
  assert.deepEqual(harness.state.audits, [])
})

test('audits the first Deactivate only and returns the retained inactive Site on repetition', async () => {
  const harness = createHarness()
  const first = await harness.service.deactivateSite(siteId, admin)
  const second = await harness.service.deactivateSite(siteId, admin)

  assert.equal(first.isActive, false)
  assert.equal(second.isActive, false)
  assert.equal(harness.state.sites.length, 1)
  assert.deepEqual(harness.state.audits.map(({ action }) => action), ['site.deactivated'])
  const lockIndex = harness.calls.findIndex(({ text }) =>
    text.startsWith('SELECT') && text.includes('FROM sites') && text.includes('FOR UPDATE'))
  const deactivateIndex = harness.calls.findIndex(({ text }) =>
    text.startsWith('UPDATE sites') && text.includes('SET is_active = false'))
  assert.ok(lockIndex >= 0)
  assert.ok(deactivateIndex > lockIndex)
})

test('deactivates a Site with dependent records without deleting or changing dependents', async () => {
  const harness = createHarness()
  const dependenciesBefore = structuredClone(harness.state.dependencies)
  const result = await harness.service.deactivateSite(siteId, admin)

  assert.equal(result.isActive, false)
  assert.equal(harness.state.sites.length, 1)
  assert.deepEqual(harness.state.dependencies, dependenciesBefore)
  assert.equal(harness.state.audits[0].action, 'site.deactivated')
  assert.equal(harness.state.audits[0].resourceType, 'site')
  assert.equal(harness.state.audits[0].resourceId, siteId)
  assert.equal(harness.calls.some(({ text }) => /\bDELETE\b|\bTRUNCATE\b/i.test(text)), false)
})

test('rejects duplicate Site codes with a safe conflict and no Audit event', async () => {
  const harness = createHarness()
  await assert.rejects(harness.service.createSite({
    code: 'HEAD-OFFICE',
    displayName: 'Duplicate',
  }, admin), {
    code: 'SITE_CODE_CONFLICT',
    statusCode: 409,
  })
  assert.equal(harness.state.sites.length, 1)
  assert.deepEqual(harness.state.audits, [])
})

test('allows Admin and Network Engineer writes, denies Viewer and untrusted actors', async () => {
  for (const actor of [admin, engineer]) {
    const harness = createHarness()
    await harness.service.createSite({ code: 'BRANCH-1', displayName: 'Branch One' }, actor)
    await harness.service.updateSite(siteId, { displayName: 'HQ' }, actor)
  }

  const viewerHarness = createHarness()
  await assert.rejects(
    viewerHarness.service.createSite({ code: 'BRANCH-1', displayName: 'Branch One' }, viewer),
    { code: 'FORBIDDEN', statusCode: 403 },
  )
  await assert.rejects(
    viewerHarness.service.updateSite(siteId, { displayName: 'HQ' }, viewer),
    { code: 'FORBIDDEN', statusCode: 403 },
  )
  for (const actor of [engineer, viewer]) {
    await assert.rejects(viewerHarness.service.deactivateSite(siteId, actor), {
      code: 'FORBIDDEN',
      statusCode: 403,
    })
  }
  await assert.rejects(
    viewerHarness.service.createSite({ code: 'BRANCH-1', displayName: 'Branch One' }, {
      userId: adminId,
      role: 'admin',
    }),
    { code: 'AUTHENTICATION_REQUIRED', statusCode: 401 },
  )
  assert.equal(viewerHarness.transactionCount, 0)
})

test('rejects invalid IDs, missing required values, unsupported fields, and invalid metadata types', async () => {
  const harness = createHarness()
  for (const input of [
    {},
    { code: 'BRANCH-1' },
    { displayName: 'Branch One' },
    { code: ' BRANCH-1 ', displayName: 'Branch One', actorUserId: adminId },
    { code: 'BRANCH-1', displayName: 'Branch One', auditEvent: 'forged' },
    { code: 'BRANCH-1', displayName: 'Branch One', address: 12 },
  ]) {
    await assert.rejects(harness.service.createSite(input, admin))
  }
  for (const input of [
    {},
    { displayName: 'HQ', code: 'BRANCH-1' },
    { displayName: 'HQ', address: 'new address' },
    { displayName: 'HQ', isActive: false },
    { displayName: 'HQ', requestId },
  ]) {
    await assert.rejects(harness.service.updateSite(siteId, input, admin))
  }
  await assert.rejects(harness.service.updateSite('invalid', { displayName: 'HQ' }, admin), {
    code: 'INVALID_SITE_ID',
    statusCode: 422,
  })
  await assert.rejects(harness.service.deactivateSite('invalid', admin), {
    code: 'INVALID_SITE_ID',
    statusCode: 422,
  })
  assert.equal(harness.transactionCount, 0)
})

test('returns not-found for valid unknown Site IDs', async () => {
  const harness = createHarness()
  const missingId = '00000000-0000-4000-8000-000000000099'
  await assert.rejects(harness.service.updateSite(missingId, { displayName: 'Missing' }, admin), {
    code: 'SITE_NOT_FOUND',
    statusCode: 404,
  })
  await assert.rejects(harness.service.deactivateSite(missingId, admin), {
    code: 'SITE_NOT_FOUND',
    statusCode: 404,
  })
})

test('rolls back Create, Update, and Deactivate if the corresponding Audit insert fails', async () => {
  for (const [action, mutate] of [
    ['site.created', (service) => service.createSite({
      code: 'BRANCH-1',
      displayName: 'Branch One',
    }, admin)],
    ['site.updated', (service) => service.updateSite(siteId, { displayName: 'HQ' }, admin)],
    ['site.deactivated', (service) => service.deactivateSite(siteId, admin)],
  ]) {
    const original = [existingSite()]
    const harness = createHarness({ sites: original, failAuditAction: action })
    await assert.rejects(mutate(harness.service), {
      code: 'DATABASE_OPERATION_FAILED',
      statusCode: 500,
    })
    assert.deepEqual(harness.state.sites, original)
    assert.deepEqual(harness.state.audits, [])
    assert.ok(harness.calls.some(({ text }) => text === 'ROLLBACK'))
  }
})
