import assert from 'node:assert/strict'
import test from 'node:test'
import dashboardRoutes from '../../src/routes/dashboardRoutes.js'
import reportRoutes from '../../src/routes/reportRoutes.js'
import { isAuthorized } from '../../src/middlewares/authorize.js'

const expectedReports = new Map([
  ['/sites', 'sites'],
  ['/devices', 'devices'],
  ['/interfaces', 'interfaces'],
  ['/vlans', 'vlans'],
  ['/ipam/prefixes', 'prefixes'],
  ['/ipam/addresses', 'addresses'],
  ['/racks', 'racks'],
  ['/rack-placements', 'placements'],
  ['/connections', 'connections'],
])

function routeHandlers(router, path) {
  const layer = router.stack.find((entry) => entry.route?.path === path)
  assert.ok(layer, `missing route ${path}`)
  return layer.route.stack.map((entry) => entry.handle)
}

function validate(handler, query) {
  let receivedError
  const request = { query }
  handler(request, {}, (error) => { receivedError = error })
  return { request, error: receivedError }
}

test('registers the Dashboard and all nine exact report GET routes', () => {
  assert.equal(dashboardRoutes.stack.length, 1)
  assert.equal(dashboardRoutes.stack[0].route.path, '/summary')
  assert.equal(dashboardRoutes.stack[0].route.methods.get, true)
  assert.equal(reportRoutes.stack.length, expectedReports.size)
  for (const [path] of expectedReports) {
    const handlers = routeHandlers(reportRoutes, path)
    assert.equal(handlers.length, 4)
    assert.equal(handlers[0].name, 'requireSession')
    const unknown = validate(handlers[2], { unexpected: 'value' })
    assert.equal(unknown.error.statusCode, 400, path)
    assert.equal(unknown.error.code, 'UNKNOWN_QUERY_PARAMETER', path)
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, 'standardReports', 'read'), true)
    }
    assert.equal(isAuthorized('viewer', 'standardReports', 'create'), false)
  }
  assert.equal(isAuthorized('admin', 'dashboard', 'read'), true)
  assert.equal(isAuthorized('network-engineer', 'dashboard', 'read'), true)
  assert.equal(isAuthorized('viewer', 'dashboard', 'read'), true)
})

test('validates common pagination, sort, filter types and rejects unknown query parameters', () => {
  const devicesValidator = routeHandlers(reportRoutes, '/devices')[2]
  const valid = validate(devicesValidator, {
    siteId: '00000000-0000-4000-8000-000000000001',
    status: 'maintenance',
    limit: '100',
    offset: '20',
    sortBy: 'name',
    sortOrder: 'desc',
  })
  assert.equal(valid.error, undefined)
  assert.deepEqual(valid.request.validated.query, {
    siteId: '00000000-0000-4000-8000-000000000001',
    status: 'maintenance',
    limit: 100,
    offset: 20,
    sortBy: 'name',
    sortOrder: 'desc',
  })

  const unknown = validate(devicesValidator, { mystery: 'true' })
  assert.equal(unknown.error.statusCode, 400)
  assert.equal(unknown.error.code, 'UNKNOWN_QUERY_PARAMETER')

  const invalid = validate(devicesValidator, { siteId: 'bad', limit: '101' })
  assert.equal(invalid.error.code, 'VALIDATION_ERROR')
  assert.equal(invalid.error.statusCode, 422)
})

test('applies each endpoint-specific allowlist and normalizes timestamps and booleans', () => {
  const placementsValidator = routeHandlers(reportRoutes, '/rack-placements')[2]
  const valid = validate(placementsValidator, {
    placementStatus: 'current',
    asOf: '2026-11-14T12:30:00+03:30',
  })
  assert.equal(valid.error, undefined)
  assert.equal(valid.request.validated.query.placementStatus, 'current')
  assert.equal(valid.request.validated.query.asOf, '2026-11-14T12:30:00+03:30')
  assert.equal(
    validate(placementsValidator, { asOf: 'not-a-timestamp' }).error.code,
    'VALIDATION_ERROR',
  )
  assert.equal(
    validate(placementsValidator, { asOf: '2026-02-31T12:30:00Z' }).error.code,
    'VALIDATION_ERROR',
  )
  assert.equal(
    validate(placementsValidator, { asOf: '0000-01-01T00:00:00Z' }).error.code,
    'VALIDATION_ERROR',
  )
  const firstSupportedYear = validate(placementsValidator, {
    asOf: '0001-01-01T00:00:00Z',
  })
  assert.equal(firstSupportedYear.error, undefined)
  assert.equal(firstSupportedYear.request.validated.query.asOf, '0001-01-01T00:00:00Z')
  assert.equal(
    validate(placementsValidator, { asOf: '2024-02-29T12:00:00Z' }).error,
    undefined,
  )
  for (const asOf of [
    '2025-02-29T12:00:00Z',
    '2026-02-30T12:00:00Z',
    '2026-04-31T12:00:00Z',
    '2026-00-01T00:00:00Z',
    '2026-13-01T00:00:00Z',
    '2026-01-00T00:00:00Z',
    '2026-01-32T00:00:00Z',
  ]) {
    assert.equal(validate(placementsValidator, { asOf }).error.code, 'VALIDATION_ERROR', asOf)
  }
  const preciseAsOf = '2026-11-14T12:30:00.123456+03:30'
  assert.equal(validate(placementsValidator, { asOf: preciseAsOf }).error, undefined)
  assert.equal(
    validate(placementsValidator, { asOf: '2026-11-14T12:30:00.1234567Z' }).error.code,
    'VALIDATION_ERROR',
  )

  const connectionsValidator = routeHandlers(reportRoutes, '/connections')[2]
  const connection = validate(connectionsValidator, {
    ended: 'false',
    siteId: '00000000-0000-4000-8000-000000000001',
  })
  assert.equal(connection.error, undefined)
  assert.equal(connection.request.validated.query.ended, false)
  assert.equal(connection.request.validated.query.limit, 50)

  const dashboardValidator = routeHandlers(dashboardRoutes, '/summary')[2]
  const dashboard = validate(dashboardValidator, {
    siteId: '00000000-0000-4000-8000-000000000001',
  })
  assert.equal(dashboard.error, undefined)
  assert.equal(dashboard.request.validated.query.siteId, '00000000-0000-4000-8000-000000000001')
  assert.equal(validate(dashboardValidator, { asOf: '2026-11-14T12:30:00Z' }).error.code,
    'UNKNOWN_QUERY_PARAMETER')
})

test('validates PostgreSQL timezone displacement limits without rewriting asOf', () => {
  const racksValidator = routeHandlers(reportRoutes, '/racks')[2]
  const accepted = [
    '2026-11-14T12:30:00Z',
    '2026-11-14T12:30:00+00:00',
    '2026-11-14T12:30:00+03:30',
    '2026-11-14T12:30:00-03:30',
    '2026-11-14T12:30:00+15:59',
    '2026-11-14T12:30:00-15:59',
    '2026-11-14T12:30:00.123456+15:59',
  ]
  for (const asOf of accepted) {
    const result = validate(racksValidator, { asOf })
    assert.equal(result.error, undefined, asOf)
    assert.equal(result.request.validated.query.asOf, asOf)
  }

  const equivalent = [
    '2026-11-14T12:30:00+03:30',
    '2026-11-14T09:00:00Z',
  ]
  for (const asOf of equivalent) {
    assert.equal(validate(racksValidator, { asOf }).error, undefined)
  }
  assert.equal(Date.parse(equivalent[0]), Date.parse(equivalent[1]))
})

test('rejects invalid timezone offsets and precision before repository invocation', () => {
  const racksValidator = routeHandlers(reportRoutes, '/racks')[2]
  const rejected = [
    '2026-11-14T12:30:00+16:00',
    '2026-11-14T12:30:00-16:00',
    '2026-11-14T12:30:00+23:59',
    '2026-11-14T12:30:00-23:59',
    '2026-11-14T12:30:00+15:60',
    '2026-11-14T12:30:00-15:60',
    '2026-11-14T12:30:00.1234567Z',
  ]

  for (const asOf of rejected) {
    let repositoryCalls = 0
    let receivedError
    const request = { query: { asOf } }
    const downstreamController = () => {
      repositoryCalls += 1
    }
    racksValidator(request, {}, (error) => {
      receivedError = error
      if (!error) downstreamController(request)
    })
    assert.equal(receivedError?.statusCode, 422, asOf)
    assert.equal(receivedError?.code, 'VALIDATION_ERROR', asOf)
    assert.equal(repositoryCalls, 0, asOf)
  }
})

test('rejects year zero before downstream controller or repository execution', () => {
  const placementsValidator = routeHandlers(reportRoutes, '/rack-placements')[2]
  let downstreamCalls = 0
  let receivedError
  placementsValidator(
    { query: { asOf: '0000-01-01T00:00:00Z' } },
    {},
    (error) => {
      receivedError = error
      if (!error) downstreamCalls += 1
    },
  )

  assert.equal(receivedError?.statusCode, 422)
  assert.equal(receivedError?.code, 'VALIDATION_ERROR')
  assert.equal(downstreamCalls, 0)
})
