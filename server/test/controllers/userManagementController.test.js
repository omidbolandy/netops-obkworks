import assert from 'node:assert/strict'
import test from 'node:test'
import { createUserManagementController } from '../../src/controllers/userManagementController.js'

const userId = '00000000-0000-4000-8000-000000000001'

test('returns the revoked Session count without exposing Session data', async () => {
  const actor = Object.freeze({ userId, role: 'admin' })
  const controller = createUserManagementController({
    async revokeUserSessions(targetUserId, authContext, requestId) {
      assert.equal(targetUserId, userId)
      assert.equal(authContext, actor)
      assert.equal(requestId, 'user-management-request-id')
      return 2
    },
  })
  const response = {
    headers: {},
    statusCode: undefined,
    body: undefined,
    setHeader(name, value) { this.headers[name] = value },
    status(value) { this.statusCode = value; return this },
    json(value) { this.body = value },
  }
  let forwardedError

  await controller.revokeUserSessions({
    auth: actor,
    requestId: 'user-management-request-id',
    validated: { params: { userId } },
  }, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body, { revokedCount: 2 })
  assert.equal(response.headers['Cache-Control'], 'no-store')
  assert.equal(response.headers.Pragma, 'no-cache')
})

test('returns zero for no-op revocation and forwards service errors', async () => {
  const controller = createUserManagementController({
    async revokeUserSessions() { return 0 },
  })
  const response = {
    status(value) { this.statusCode = value; return this },
    json(value) { this.body = value },
    setHeader() {},
  }
  await controller.revokeUserSessions({
    auth: { userId, role: 'admin' },
    validated: { params: { userId } },
  }, response, (error) => { assert.equal(error, undefined) })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body, { revokedCount: 0 })

  const failure = new Error('test failure')
  const failedController = createUserManagementController({
    async revokeUserSessions() { throw failure },
  })
  let forwardedError
  await failedController.revokeUserSessions({
    auth: { userId, role: 'admin' },
    validated: { params: { userId } },
  }, {
    setHeader() {},
    status() { assert.fail('Failed requests must not send a success response') },
    json() { assert.fail('Failed requests must not send a response body') },
  }, (error) => { forwardedError = error })
  assert.equal(forwardedError, failure)
})
