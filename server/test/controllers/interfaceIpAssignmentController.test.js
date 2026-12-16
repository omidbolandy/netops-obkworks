import assert from 'node:assert/strict'
import test from 'node:test'
import { createInterfaceIpAssignmentController } from '../../src/controllers/interfaceIpAssignmentController.js'

const assignmentId = '00000000-0000-4000-8000-000000000001'

test('Assignment Create and Release call their service operations with validated fields', async () => {
  const calls = []
  const controller = createInterfaceIpAssignmentController({
    async createInterfaceIpAssignment(...args) {
      calls.push(['createInterfaceIpAssignment', ...args])
      return { id: assignmentId }
    },
    async releaseInterfaceIpAssignment(...args) {
      calls.push(['releaseInterfaceIpAssignment', ...args])
      return { id: assignmentId, releasedAt: new Date() }
    },
  })
  const response = {
    status(value) { this.statusCode = value; return this },
    json(value) { this.body = value; return this },
  }
  const auth = { userId: '00000000-0000-4000-8000-000000000002', role: 'admin' }

  await controller.createInterfaceIpAssignment({
    auth,
    validated: {
      body: {
        interfaceId: '00000000-0000-4000-8000-000000000003',
        ipAddressId: '00000000-0000-4000-8000-000000000004',
      },
    },
  }, response, assert.fail)
  assert.equal(response.statusCode, 201)
  await controller.releaseInterfaceIpAssignment({
    auth,
    validated: { params: { assignmentId }, body: {} },
  }, response, assert.fail)
  assert.equal(response.statusCode, 200)

  assert.deepEqual(calls.map(([method]) => method), [
    'createInterfaceIpAssignment',
    'releaseInterfaceIpAssignment',
  ])
  assert.equal(calls[0][2], auth)
  assert.equal(calls[1][1], assignmentId)
})
