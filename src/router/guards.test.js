import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuthNavigationGuard } from './guards.js'
import { managementPages } from './managementPages.js'

test('initializes the session before protected navigation and preserves the requested path', async () => {
  let initialized = false
  const guard = createAuthNavigationGuard(() => ({
    async initialize() { initialized = true },
    isAuthenticated: false,
    role: null,
  }))

  const result = await guard({
    name: 'app-sites',
    fullPath: '/app/sites?limit=10',
    meta: { requiresAuth: true },
  })

  assert.equal(initialized, true)
  assert.deepEqual(result, {
    name: 'login',
    query: { redirect: '/app/sites?limit=10' },
  })
})

test('redirects authenticated users away from Login and blocks disallowed roles', async () => {
  const authenticatedStore = {
    async initialize() {},
    isAuthenticated: true,
    role: 'viewer',
  }
  const guard = createAuthNavigationGuard(() => authenticatedStore)

  assert.deepEqual(await guard({ name: 'login', meta: {} }), { name: 'app-dashboard' })
  assert.deepEqual(await guard({
    name: 'app-users-roles',
    fullPath: '/app/users-roles',
    meta: { requiresAuth: true, allowedRoles: ['admin'] },
  }), { name: 'app-access-denied' })
})

test('limits Audit Logs to Admin and keeps Viewer routes read-only in the UI policy', () => {
  const auditLogs = managementPages.find((page) => page.name === 'app-audit-logs')
  const userManagement = managementPages.find((page) => page.name === 'app-users-roles')
  assert.deepEqual(auditLogs.allowedRoles, ['admin'])
  assert.deepEqual(userManagement.allowedRoles, ['admin'])
  assert.ok(managementPages
    .filter((page) => page.name !== 'app-audit-logs' && page.name !== 'app-users-roles')
    .every((page) => page.allowedRoles.includes('viewer')))
})

test('allows every authenticated role to open the Device Types management page', async () => {
  const page = managementPages.find(({ name }) => name === 'app-device-types')
  for (const role of ['admin', 'network-engineer', 'viewer']) {
    const guard = createAuthNavigationGuard(() => ({
      async initialize() {},
      isAuthenticated: true,
      role,
    }))
    assert.equal(await guard({
      name: page.name,
      fullPath: `/app/${page.path}`,
      meta: { requiresAuth: true, allowedRoles: page.allowedRoles },
    }), true)
  }
})
