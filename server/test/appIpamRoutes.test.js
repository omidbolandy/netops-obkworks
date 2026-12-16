import assert from 'node:assert/strict'
import test from 'node:test'
import app from '../src/app.js'
import { attachRequestContext } from '../src/middlewares/requestContext.js'
import interfaceIpAssignmentRoutes from '../src/routes/interfaceIpAssignmentRoutes.js'
import ipAddressRoutes from '../src/routes/ipAddressRoutes.js'
import networkPrefixRoutes from '../src/routes/networkPrefixRoutes.js'

test('mounts each IPAM router at its approved API base path', () => {
  for (const [path, router] of [
    ['/api/v1/network-prefixes', networkPrefixRoutes],
    ['/api/v1/ip-addresses', ipAddressRoutes],
    ['/api/v1/interface-ip-assignments', interfaceIpAssignmentRoutes],
  ]) {
    const mounts = app.router.stack.filter((layer) => layer.handle === router)
    assert.equal(mounts.length, 1)
    assert.equal(mounts[0].matchers.some((matchesPath) => matchesPath(path)), true)
  }
})

test('mounts server Request Context across every API v1 route group', () => {
  const contextMounts = app.router.stack.filter(
    (layer) => layer.handle === attachRequestContext,
  )
  assert.equal(contextMounts.length, 1)

  for (const path of [
    '/api/v1/auth',
    '/api/v1/audit-logs',
    '/api/v1/connections',
    '/api/v1/dashboard',
    '/api/v1/device-types',
    '/api/v1/devices',
    '/api/v1/health',
    '/api/v1/interfaces',
    '/api/v1/interface-ip-assignments',
    '/api/v1/interface-vlan-memberships',
    '/api/v1/ip-addresses',
    '/api/v1/network-prefixes',
    '/api/v1/racks',
    '/api/v1/reports',
    '/api/v1/rack-placements',
    '/api/v1/sites',
    '/api/v1/vlans',
    '/api/v1/users',
  ]) {
    assert.equal(contextMounts[0].matchers.some((matchesPath) => matchesPath(path)), true)
  }
})
