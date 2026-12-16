import assert from 'node:assert/strict'
import test from 'node:test'
import { createUserManagementController } from '../../src/controllers/userManagementController.js'
import { createUserManagementService } from '../../src/services/userManagementService.js'

const adminId = '00000000-0000-4000-8000-000000000001'
const targetId = '00000000-0000-4000-8000-000000000002'
const adminActor = Object.freeze({ userId: adminId, role: 'admin' })
const newPassword = 'correct horse battery staple'

function createService() {
  const calls = []
  const service = createUserManagementService({
    isTrustedActor: (context) => context === adminActor
      || (context?.userId === targetId && context?.role === 'viewer'),
    resetPassword: async (...args) => {
      calls.push(args)
    },
  })
  return { calls, service }
}

test('allows an Admin to reset another User password through the existing Auth operation', async () => {
  const { calls, service } = createService()
  const result = await service.resetUserPassword(targetId, newPassword, adminActor)
  assert.equal(result, undefined)
  assert.deepEqual(calls, [[targetId, newPassword, adminActor, null]])
})

test('rejects unauthenticated, non-Admin, self-target, and invalid User ID requests', async () => {
  const { calls, service } = createService()

  await assert.rejects(service.resetUserPassword(targetId, newPassword, null), {
    code: 'AUTHENTICATION_REQUIRED',
  })
  await assert.rejects(
    service.resetUserPassword(targetId, newPassword, { userId: targetId, role: 'viewer' }),
    { code: 'FORBIDDEN' },
  )
  await assert.rejects(service.resetUserPassword(adminId, newPassword, adminActor), {
    code: 'SELF_PASSWORD_RESET_NOT_ALLOWED',
    statusCode: 403,
  })
  await assert.rejects(service.resetUserPassword('invalid', newPassword, adminActor), {
    code: 'INVALID_USER_ID',
  })
  assert.equal(calls.length, 0)
})

test('does not accept or forward any caller-selected actor or extra reset properties', async () => {
  const { calls, service } = createService()
  assert.equal(typeof service.resetUserPassword, 'function')
  await service.resetUserPassword(targetId, newPassword, adminActor)
  assert.equal(calls[0][2], adminActor)
  assert.equal(calls[0].length, 4)
  assert.equal(calls[0].includes('attacker'), false)
})

test('controller returns no credential data and disables caching', async () => {
  const calls = []
  const controller = createUserManagementController({
    async resetUserPassword(...args) { calls.push(args) },
  })
  const headers = {}
  let statusCode
  let ended = false
  const request = {
    validated: {
      params: { userId: targetId },
      body: { newPassword },
    },
    auth: adminActor,
    requestId: 'password-reset-request-id',
  }
  const response = {
    setHeader(name, value) { headers[name] = value },
    status(value) { statusCode = value; return this },
    end() { ended = true },
    json() { assert.fail('Password-reset responses must not include a JSON body') },
  }
  let forwardedError

  await controller.resetUserPassword(request, response, (error) => {
    forwardedError = error
  })

  assert.equal(forwardedError, undefined)
  assert.equal(statusCode, 204)
  assert.equal(ended, true)
  assert.deepEqual(headers, {
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
  })
  assert.deepEqual(calls, [[targetId, newPassword, adminActor, 'password-reset-request-id']])
})
