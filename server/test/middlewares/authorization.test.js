import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuthorize, isAuthorized } from '../../src/middlewares/authorize.js'

const roles = ['admin', 'network-engineer', 'viewer']
const userId = '00000000-0000-4000-8000-000000000001'
const inventoryEntities = [
  'sites',
  'devices',
  'interfaces',
  'connections',
  'racks',
  'rackPlacements',
  'networkPrefixes',
  'ipAddresses',
  'interfaceIpAssignments',
  'vlans',
  'interfaceVlanMemberships',
]
const readableResources = [
  'inventory',
  'topology',
  'dashboard',
  'standardReports',
  ...inventoryEntities,
  'deviceTypes',
]
const writableResources = [...inventoryEntities]

test('allows all roles to read approved inventory, topology, dashboard, and standard reports', () => {
  for (const role of roles) {
    for (const resource of readableResources) {
      assert.equal(isAuthorized(role, resource, 'read'), true, `${role} should read ${resource}`)
    }
  }
})

test('allows Admin and Network Engineer to create and update only supported network entities', () => {
  for (const role of ['admin', 'network-engineer']) {
    for (const resource of writableResources) {
      assert.equal(isAuthorized(role, resource, 'create'), true)
      assert.equal(isAuthorized(role, resource, 'update'), true)
    }
  }
  for (const resource of writableResources) {
    assert.equal(isAuthorized('viewer', resource, 'create'), false)
    assert.equal(isAuthorized('viewer', resource, 'update'), false)
  }
})

test('scopes Membership Remove to Admin and Network Engineer without changing other permissions', () => {
  for (const role of ['admin', 'network-engineer']) {
    assert.equal(isAuthorized(role, 'interfaceVlanMemberships', 'remove'), true)
  }
  assert.equal(isAuthorized('viewer', 'interfaceVlanMemberships', 'remove'), false)

  for (const resource of inventoryEntities.filter((entity) =>
    entity !== 'interfaceVlanMemberships')) {
    for (const role of roles) {
      assert.equal(isAuthorized(role, resource, 'remove'), false)
    }
  }

  for (const resource of inventoryEntities) {
    assert.equal(isAuthorized('admin', resource, 'create'), true)
    assert.equal(isAuthorized('network-engineer', resource, 'create'), true)
    assert.equal(isAuthorized('viewer', resource, 'create'), false)
    assert.equal(isAuthorized('admin', resource, 'update'), true)
    assert.equal(isAuthorized('network-engineer', resource, 'update'), true)
    assert.equal(isAuthorized('viewer', resource, 'update'), false)
    for (const role of roles) {
      assert.equal(isAuthorized(role, resource, 'read'), true)
    }
  }
})

test('limits user, role, security, audit, and Device Type management to Admin', () => {
  const adminOnly = [
    ['deviceTypes', 'create'],
    ['deviceTypes', 'update'],
    ['deviceTypes', 'deactivate'],
    ['users', 'read'],
    ['users', 'provision'],
    ['users', 'resetPassword'],
    ['users', 'revokeSessions'],
    ['roles', 'assign'],
    ['securitySettings', 'update'],
    ['auditLogs', 'read'],
  ]

  for (const [resource, action] of adminOnly) {
    assert.equal(isAuthorized('admin', resource, action), true)
    assert.equal(isAuthorized('network-engineer', resource, action), false)
    assert.equal(isAuthorized('viewer', resource, action), false)
  }
})

test('denies sensitive reports and all generic delete, truncate, and deactivation actions', () => {
  for (const role of roles) {
    assert.equal(isAuthorized(role, 'sensitiveReports', 'read'), false)
    for (const resource of [
      ...readableResources,
      'users',
      'roles',
      'securitySettings',
      'auditLogs',
    ]) {
      assert.equal(isAuthorized(role, resource, 'delete'), false)
      assert.equal(isAuthorized(role, resource, 'hardDelete'), false)
      assert.equal(isAuthorized(role, resource, 'truncate'), false)
      if (resource !== 'sites' && resource !== 'deviceTypes') {
        assert.equal(isAuthorized(role, resource, 'deactivate'), false)
      }
    }
  }
  assert.equal(isAuthorized('network-engineer', 'sites', 'deactivate'), false)
  assert.equal(isAuthorized('viewer', 'deviceTypes', 'deactivate'), false)
})

test('permits only the explicit Site and Device Type lifecycle operations and Device status action', () => {
  assert.equal(isAuthorized('admin', 'sites', 'deactivate'), true)
  assert.equal(isAuthorized('admin', 'deviceTypes', 'deactivate'), true)
  assert.equal(isAuthorized('admin', 'devices', 'setStatus'), true)
  assert.equal(isAuthorized('network-engineer', 'devices', 'setStatus'), true)
  assert.equal(isAuthorized('viewer', 'devices', 'setStatus'), false)
  assert.equal(isAuthorized('network-engineer', 'deviceTypes', 'deactivate'), false)
})

test('denies missing, malformed, unknown roles and unknown resources or actions', () => {
  for (const invalidRole of [undefined, null, '', 'Admin', 'admin ', 'owner', {}, ['admin']]) {
    assert.equal(isAuthorized(invalidRole, 'inventory', 'read'), false)
  }
  assert.equal(isAuthorized('admin', 'unknownResource', 'read'), false)
  assert.equal(isAuthorized('admin', 'inventory', 'unknownAction'), false)
  assert.equal(isAuthorized('admin', null, 'read'), false)
  assert.equal(isAuthorized('admin', 'inventory', null), false)
})

test('rejects caller-supplied authenticated context without Session middleware proof', () => {
  const authorize = createAuthorize('devices', 'update')
  const request = {
    auth: { userId, role: 'admin' },
  }
  let authorizationError
  let controllerCalled = false

  authorize(request, {}, (error) => {
    authorizationError = error
    if (!error) controllerCalled = true
  })

  assert.equal(authorizationError.code, 'AUTHENTICATION_REQUIRED')
  assert.equal(controllerCalled, false)
})

test('does not assign an Actor or write Audit for unauthenticated denials', async () => {
  let auditCalls = 0
  const authorize = createAuthorize('auditLogs', 'read', {
    auditTransaction: async () => { auditCalls += 1 },
  })
  let authenticationError

  await authorize({
    auth: { userId, role: 'viewer' },
  }, {}, (error) => { authenticationError = error })

  assert.equal(authenticationError?.statusCode, 401)
  assert.equal(auditCalls, 0)
})

test('denies when no Session middleware established the authenticated context', () => {
  const authorize = createAuthorize('inventory', 'read')
  let error

  authorize({ auth: { userId, role: 'admin' } }, {}, (receivedError) => {
    error = receivedError
  })

  assert.equal(error.code, 'AUTHENTICATION_REQUIRED')
})
