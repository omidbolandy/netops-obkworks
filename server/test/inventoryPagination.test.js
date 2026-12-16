import assert from 'node:assert/strict'
import test from 'node:test'
import { createSiteController, siteController } from '../src/controllers/siteController.js'
import { createConnectionRepository } from '../src/repositories/connectionRepository.js'
import { createDeviceRepository } from '../src/repositories/deviceRepository.js'
import { createDeviceTypeRepository } from '../src/repositories/deviceTypeRepository.js'
import { createInterfaceIpAssignmentRepository } from '../src/repositories/interfaceIpAssignmentRepository.js'
import { createInterfaceRepository } from '../src/repositories/interfaceRepository.js'
import { createInterfaceVlanMembershipRepository } from '../src/repositories/interfaceVlanMembershipRepository.js'
import { createIpAddressRepository } from '../src/repositories/ipAddressRepository.js'
import { createNetworkPrefixRepository } from '../src/repositories/networkPrefixRepository.js'
import { createRackPlacementRepository } from '../src/repositories/rackPlacementRepository.js'
import { createRackRepository } from '../src/repositories/rackRepository.js'
import { createSiteRepository } from '../src/repositories/siteRepository.js'
import { createVlanRepository } from '../src/repositories/vlanRepository.js'
import { executePaginatedList } from '../src/repositories/paginatedList.js'
import connectionRoutes from '../src/routes/connectionRoutes.js'
import deviceTypeRoutes from '../src/routes/deviceTypeRoutes.js'
import deviceRoutes from '../src/routes/deviceRoutes.js'
import interfaceIpAssignmentRoutes from '../src/routes/interfaceIpAssignmentRoutes.js'
import interfaceRoutes from '../src/routes/interfaceRoutes.js'
import interfaceVlanMembershipRoutes from '../src/routes/interfaceVlanMembershipRoutes.js'
import ipAddressRoutes from '../src/routes/ipAddressRoutes.js'
import networkPrefixRoutes from '../src/routes/networkPrefixRoutes.js'
import rackPlacementRoutes from '../src/routes/rackPlacementRoutes.js'
import rackRoutes from '../src/routes/rackRoutes.js'
import siteRoutes from '../src/routes/siteRoutes.js'
import vlanRoutes from '../src/routes/vlanRoutes.js'
import {
  validateInventoryListQuery,
  validateInventoryLookupQuery,
  validateUnscopedInventoryListQuery,
} from '../src/validation/inventoryListQuery.js'
import { isAuthorized } from '../src/middlewares/authorize.js'

test('validates pagination defaults, bounds, and trimmed bounded search', () => {
  assert.deepEqual(validateInventoryListQuery({}), {
    value: { limit: 50, offset: 0, search: null },
    issues: [],
  })
  assert.deepEqual(validateInventoryListQuery({
    limit: '100',
    offset: '12',
    search: '  core switch  ',
  }), {
    value: { limit: 100, offset: 12, search: 'core switch' },
    issues: [],
  })
  assert.deepEqual(validateInventoryListQuery({
    limit: '101',
    offset: '-1',
    search: 'x'.repeat(101),
  }).issues.map(({ field }) => field), ['limit', 'offset', 'search'])
  assert.equal(validateInventoryListQuery({ limit: '0' }).issues[0].field, 'limit')
  assert.equal(validateInventoryListQuery({ search: ['multiple'] }).issues[0].field, 'search')
  assert.equal(validateInventoryListQuery({ filter: 'x' }).issues[0].field, 'query')
})

test('validates optional Site UUIDs and keeps Sites and Device Types unscoped', () => {
  const mainOfficeId = '00000000-0000-4000-8000-000000000001'
  const ahvazBranchId = '00000000-0000-4000-8000-000000000002'
  assert.deepEqual(validateInventoryListQuery({ siteId: mainOfficeId }).value, {
    limit: 50,
    offset: 0,
    search: null,
    siteId: mainOfficeId,
  })
  assert.equal(validateInventoryListQuery({ siteId: ahvazBranchId.toUpperCase() }).value.siteId,
    ahvazBranchId)
  assert.equal(validateInventoryListQuery({ siteId: 'invalid' }).issues[0].field, 'siteId')
  assert.equal(validateInventoryListQuery({ siteId: [mainOfficeId] }).issues[0].field, 'siteId')
  assert.equal(validateUnscopedInventoryListQuery({ siteId: mainOfficeId }).issues[0].field, 'query')
})

test('executes paginated count and search queries with bound values and stable SQL ordering', async () => {
  const calls = []
  const repository = {
    async query(text, values) {
      calls.push({ text, values })
      return calls.length === 1
        ? { rows: [{ total: '37' }] }
        : { rows: [{ id: 'item-1' }] }
    },
  }

  const result = await executePaginatedList(repository, {
    fields: 'inventory.id',
    from: 'FROM inventory',
    orderBy: 'inventory.code ASC, inventory.id ASC',
    searchExpressions: ['inventory.code ILIKE $1', 'inventory.name ILIKE $1'],
    options: { limit: 20, offset: 10, search: 'core' },
  })

  assert.deepEqual(result, { rows: [{ id: 'item-1' }], total: 37 })
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0].values, ['%core%'])
  assert.match(calls[0].text, /COUNT\(\*\)/)
  assert.match(calls[0].text, /inventory\.code ILIKE \$1 OR inventory\.name ILIKE \$1/)
  assert.deepEqual(calls[1].values, ['%core%', 20, 10])
  assert.match(calls[1].text, /ORDER BY inventory\.code ASC, inventory\.id ASC/)
  assert.match(calls[1].text, /LIMIT \$2 OFFSET \$3/)
  assert.doesNotMatch(calls.map(({ text }) => text).join('\n'), /core/)
})

test('executes Site-filtered count and page queries before pagination with bound parameters', async () => {
  const siteId = '00000000-0000-4000-8000-000000000001'
  const calls = []
  const repository = {
    async query(text, values) {
      calls.push({ text, values })
      return calls.length === 1
        ? { rows: [{ total: '7' }] }
        : { rows: [{ id: 'item-1' }] }
    },
  }
  const result = await executePaginatedList(repository, {
    fields: 'inventory.id',
    from: 'FROM inventory',
    orderBy: 'inventory.code ASC, inventory.id ASC',
    searchExpressions: ['inventory.code ILIKE $1', 'inventory.name ILIKE $1'],
    siteFilter: 'inventory.site_id = $siteId',
    options: { limit: 2, offset: 4, search: 'core', siteId },
  })

  assert.deepEqual(result, { rows: [{ id: 'item-1' }], total: 7 })
  assert.equal(calls.length, 2)
  for (const call of calls) {
    assert.match(call.text, /WHERE inventory\.site_id = \$1 AND \(inventory\.code ILIKE \$2 OR inventory\.name ILIKE \$2\)/)
    assert.deepEqual(call.values.slice(0, 2), [siteId, '%core%'])
  }
  assert.deepEqual(calls[1].values, [siteId, '%core%', 2, 4])
  assert.match(calls[1].text, /LIMIT \$3 OFFSET \$4/)
})

test('all twelve inventory repositories bind search and pagination values', async () => {
  const repositories = [
    [createSiteRepository, 'listSitesPage'],
    [createDeviceTypeRepository, 'listDeviceTypesPage'],
    [createDeviceRepository, 'listDevicesPage'],
    [createInterfaceRepository, 'listInterfacesPage'],
    [createConnectionRepository, 'listConnectionsPage'],
    [createRackRepository, 'listRacksPage'],
    [createNetworkPrefixRepository, 'listNetworkPrefixesPage'],
    [createIpAddressRepository, 'listIpAddressesPage'],
    [createVlanRepository, 'listVlansPage'],
    [createInterfaceIpAssignmentRepository, 'listInterfaceIpAssignmentsPage'],
    [createInterfaceVlanMembershipRepository, 'listInterfaceVlanMembershipsPage'],
    [createRackPlacementRepository, 'listRackPlacementsPage'],
  ]

  for (const [createRepository, methodName] of repositories) {
    const calls = []
    const repository = createRepository({
      async query(text, values) {
        calls.push({ text, values })
        return calls.length === 1
          ? { rows: [{ total: '3' }] }
          : { rows: [{ id: 'item-1' }] }
      },
    })
    const result = await repository[methodName]({
      limit: 10,
      offset: 5,
      search: 'needle',
    })

    assert.deepEqual(result, { rows: [{ id: 'item-1' }], total: 3 }, methodName)
    assert.deepEqual(calls[0].values, ['%needle%'], methodName)
    assert.deepEqual(calls[1].values, ['%needle%', 10, 5], methodName)
    assert.match(calls[0].text, /COUNT\(\*\)/, methodName)
    assert.match(calls[1].text, /ORDER BY[\s\S]+,\s*[\w.]*id ASC/, methodName)
    assert.match(calls[1].text, /LIMIT \$2 OFFSET \$3/, methodName)
  }
})

test('all Site-filtered inventory repositories apply Site scope to counts and rows', async () => {
  const sites = [
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002',
  ]
  const repositories = [
    [createDeviceRepository, 'listDevicesPage', /device\.site_id = \$1/],
    [createInterfaceRepository, 'listInterfacesPage', /device\.site_id = \$1/],
    [createVlanRepository, 'listVlansPage', /vlan\.site_id = \$1/],
    [createInterfaceVlanMembershipRepository, 'listInterfaceVlanMembershipsPage', /device\.site_id = \$1/],
    [createNetworkPrefixRepository, 'listNetworkPrefixesPage', /network_prefix\.site_id = \$1/],
    [createIpAddressRepository, 'listIpAddressesPage', /network_prefix\.site_id = \$1/],
    [createInterfaceIpAssignmentRepository, 'listInterfaceIpAssignmentsPage',
      /network_interface\.site_id = \$1[\s\S]*ip_address\.site_id = \$1[\s\S]*network_prefix\.site_id = \$1/],
    [createConnectionRepository, 'listConnectionsPage',
      /connection\.connection_type = 'physical' AND EXISTS[\s\S]*selected_interface\.site_id = \$1/],
    [createRackRepository, 'listRacksPage', /rack\.site_id = \$1/],
    [createRackPlacementRepository, 'listRackPlacementsPage',
      /rack\.site_id = \$1 AND device\.site_id = \$1/],
  ]

  for (const siteId of sites) {
    for (const [createRepository, methodName, filterPattern] of repositories) {
      const calls = []
      const repository = createRepository({
        async query(text, values) {
          calls.push({ text, values })
          return calls.length === 1
            ? { rows: [{ total: '2' }] }
            : { rows: [{ id: 'item-1' }] }
        },
      })
      const result = await repository[methodName]({
        limit: 1,
        offset: 1,
        search: null,
        siteId,
      })

      assert.deepEqual(result, { rows: [{ id: 'item-1' }], total: 2 }, methodName)
      assert.equal(calls.length, 2, methodName)
      for (const call of calls) assert.match(call.text, filterPattern, methodName)
      assert.deepEqual(calls[0].values, [siteId], methodName)
      assert.deepEqual(calls[1].values, [siteId, 1, 1], methodName)
      assert.match(calls[1].text, /LIMIT \$2 OFFSET \$3/, methodName)
      if (methodName === 'listConnectionsPage') {
        assert.match(calls[1].text, /jsonb_agg[\s\S]*endpoint\.endpoint_role/)
        assert.match(calls[1].text, /LEFT JOIN LATERAL/)
      }
    }
  }
})

test('lookup query validation accepts only an empty query', () => {
  assert.deepEqual(validateInventoryLookupQuery({}), { value: {}, issues: [] })
  assert.equal(validateInventoryLookupQuery({ limit: '10' }).issues[0].field, 'query')
})

test('only applicable inventory list routes accept Site filtering', () => {
  const scopedRoutes = [
    [deviceRoutes, 'devices'],
    [interfaceRoutes, 'interfaces'],
    [vlanRoutes, 'vlans'],
    [interfaceVlanMembershipRoutes, 'memberships'],
    [networkPrefixRoutes, 'prefixes'],
    [ipAddressRoutes, 'addresses'],
    [interfaceIpAssignmentRoutes, 'assignments'],
    [connectionRoutes, 'connections'],
    [rackRoutes, 'racks'],
    [rackPlacementRoutes, 'placements'],
  ]
  for (const [router, name] of scopedRoutes) {
    const listRoute = router.stack.find((layer) => layer.route?.path === '/')
    assert.ok(listRoute, `${name} list route exists`)
    const validationMiddleware = listRoute.route.stack[2].handle
    const request = { query: { siteId: '00000000-0000-4000-8000-000000000001' } }
    let received
    validationMiddleware(request, {}, (error) => {
      received = error
    })
    assert.equal(received, undefined, `${name} accepts a valid Site filter`)
    assert.equal(request.validated.query.siteId, '00000000-0000-4000-8000-000000000001')
  }

  for (const router of [siteRoutes, deviceTypeRoutes]) {
    const listRoute = router.stack.find((layer) => layer.route?.path === '/')
    assert.ok(listRoute)
    const validationMiddleware = listRoute.route.stack[2].handle
    let received
    validationMiddleware({ query: { siteId: '00000000-0000-4000-8000-000000000001' } }, {}, (error) => {
      received = error
    })
    assert.ok(received)
  }
})

test('all inventory lookup routes precede ID routes and retain read authorization', () => {
  const routes = [
    [siteRoutes, 'siteId', 'sites'],
    [deviceTypeRoutes, 'deviceTypeId', 'deviceTypes'],
    [deviceRoutes, 'deviceId', 'devices'],
    [interfaceRoutes, 'interfaceId', 'interfaces'],
    [connectionRoutes, 'connectionId', 'connections'],
    [rackRoutes, 'rackId', 'racks'],
    [networkPrefixRoutes, 'prefixId', 'networkPrefixes'],
    [ipAddressRoutes, 'ipAddressId', 'ipAddresses'],
    [vlanRoutes, 'vlanId', 'vlans'],
    [interfaceIpAssignmentRoutes, 'assignmentId', 'interfaceIpAssignments'],
    [interfaceVlanMembershipRoutes, 'membershipId', 'interfaceVlanMemberships'],
    [rackPlacementRoutes, 'rackPlacementId', 'rackPlacements'],
  ]

  for (const [router, idParam, permission] of routes) {
    const lookupRoute = router.stack.find((layer) => layer.route?.path === '/lookup')
    const idRoute = router.stack.find((layer) => layer.route?.path === `/:${idParam}`)
    assert.ok(lookupRoute, `${permission} lookup route exists`)
    assert.ok(idRoute, `${permission} detail route exists`)
    assert.ok(router.stack.indexOf(lookupRoute) < router.stack.indexOf(idRoute))
    assert.equal(lookupRoute.route.stack[0].handle.name, 'requireSession')
    for (const role of ['admin', 'network-engineer', 'viewer']) {
      assert.equal(isAuthorized(role, permission, 'read'), true)
    }
    assert.equal(isAuthorized('invalid-role', permission, 'read'), false)
  }
})

test('Sites lookup preserves its unpaginated read-authenticated list shape', async () => {
  const lookupRoute = siteRoutes.stack.find((layer) => layer.route?.path === '/lookup')
  assert.ok(lookupRoute)
  assert.equal(lookupRoute.route.stack[0].handle.name, 'requireSession')
  assert.equal(lookupRoute.route.stack.at(-1).handle, siteController.listSites)

  const sites = Array.from({ length: 125 }, (_, index) => ({ id: `site-${index}` }))
  const repositoryCalls = []
  const repository = createSiteRepository({
    async query(text, values) {
      repositoryCalls.push({ text, values })
      return { rows: sites }
    },
  })
  const allSites = await repository.listSites()
  assert.equal(allSites.length, 125)
  assert.deepEqual(allSites, sites)
  assert.doesNotMatch(repositoryCalls[0].text, /\bLIMIT\b|\bOFFSET\b/i)
  assert.deepEqual(repositoryCalls[0].values, [])

  const controller = createSiteController({ async listSites() { return allSites } })
  let responseBody
  await controller.listSites({}, {
    status(code) { assert.equal(code, 200); return this },
    json(body) { responseBody = body },
  }, assert.fail)
  assert.deepEqual(responseBody, { sites: allSites })
})

test('paginated controller includes response metadata and keeps the resource list key', async () => {
  const query = { limit: 25, offset: 50, search: 'core' }
  const items = [{ id: 'site-1' }]
  const controller = createSiteController({
    async listSitesPage(receivedQuery) {
      assert.deepEqual(receivedQuery, query)
      return { items, total: 76 }
    },
  })
  let responseBody
  await controller.listSitesPage({
    validated: { query },
  }, {
    status(code) { assert.equal(code, 200); return this },
    json(body) { responseBody = body },
  }, assert.fail)

  assert.deepEqual(responseBody, {
    sites: items,
    pagination: { limit: 25, offset: 50, total: 76, hasMore: true },
  })
})
