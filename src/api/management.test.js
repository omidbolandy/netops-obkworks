import assert from 'node:assert/strict'
import test from 'node:test'
import { createManagementApi } from './management.js'
import { inventoryResources, relations } from '../management/featureConfig.js'

test('inventory GETs do not attach query arguments by default', async () => {
  const calls = []
  const client = {
    get(...args) {
      calls.push(args)
      return Promise.resolve({})
    },
  }
  const api = createManagementApi(client)

  const paths = [
    ...new Set([
      ...Object.values(inventoryResources).map(({ path }) => path),
      relations.deviceTypes.path,
    ]),
  ]
  for (const path of paths) await api.get(path)

  assert.deepEqual(calls, paths.map((path) => [path, undefined]))
})

test('paginated list requests keep their documented query parameters', async () => {
  const calls = []
  const client = {
    get(...args) {
      calls.push(args)
      return Promise.resolve({})
    },
  }
  const api = createManagementApi(client)

  await api.get('/users', { limit: 50, offset: 100 })
  await api.get('/audit-logs', { limit: 50, offset: 0, action: 'user.created' })

  assert.deepEqual(calls, [
    ['/users', { params: { limit: 50, offset: 100 } }],
    ['/audit-logs', { params: { limit: 50, offset: 0, action: 'user.created' } }],
  ])
})

test('write helpers forward exact methods and empty JSON bodies', async () => {
  const calls = []
  const client = Object.fromEntries(['post', 'patch', 'delete'].map((method) => [
    method,
    (...args) => {
      calls.push([method, ...args])
      return Promise.resolve({})
    },
  ]))
  const api = createManagementApi(client)

  await api.post('/sites/00000000-0000-4000-8000-000000000001/deactivate', {})
  await api.patch('/devices/00000000-0000-4000-8000-000000000001/status', { status: 'active' })
  await api.delete('/interface-vlan-memberships/00000000-0000-4000-8000-000000000001', {})

  assert.deepEqual(calls, [
    ['post', '/sites/00000000-0000-4000-8000-000000000001/deactivate', {}],
    ['patch', '/devices/00000000-0000-4000-8000-000000000001/status', { status: 'active' }],
    ['delete', '/interface-vlan-memberships/00000000-0000-4000-8000-000000000001', { data: {} }],
  ])
})
