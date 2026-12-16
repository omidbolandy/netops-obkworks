import assert from 'node:assert/strict'
import test from 'node:test'
import { createAuthController } from '../../src/controllers/authController.js'
import { createSessionToken, SESSION_COOKIE_NAME } from '../../src/utils/authentication.js'

function createResponse() {
  return {
    headers: {},
    statusCode: undefined,
    body: undefined,
    setHeader(name, value) { this.headers[name] = value },
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
    end() { this.ended = true },
  }
}

test('passes the server Request ID through login, logout, and self-service session mutations', async () => {
  const calls = []
  const token = createSessionToken()
  const controller = createAuthController({
    async login(input) { calls.push(['login', input]); return { token } },
    async logout(token, requestId) { calls.push(['logout', token, requestId]) },
    async listSessions(actor) { calls.push(['listSessions', actor]); return [] },
    async revokeOtherSession(sessionId, actor, requestId) {
      calls.push(['revokeOtherSession', sessionId, actor, requestId])
    },
    async revokeOtherSessions(actor, requestId) {
      calls.push(['revokeOtherSessions', actor, requestId])
      return 2
    },
  })
  const actor = Object.freeze({ userId: 'user-id', role: 'viewer' })
  const requestId = 'server-generated-request-id'

  await controller.login({
    validated: { body: { email: 'person@example.test', password: 'a password' } },
    requestId,
  }, createResponse(), assert.fail)
  await controller.logout({
    headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
    requestId,
  }, createResponse(), assert.fail)
  await controller.listSessions({ auth: actor }, createResponse(), assert.fail)
  await controller.revokeOtherSession({
    auth: actor,
    requestId,
    validated: { params: { sessionId: 'session-id' } },
  }, createResponse(), assert.fail)
  await controller.revokeOtherSessions({ auth: actor, requestId }, createResponse(), assert.fail)

  assert.equal(calls[0][1].requestId, requestId)
  assert.equal(calls[1][2], requestId)
  assert.equal(calls[1][1], token)
  assert.equal(calls[2][1], actor)
  assert.deepEqual(calls[3], ['revokeOtherSession', 'session-id', actor, requestId])
  assert.deepEqual(calls[4], ['revokeOtherSessions', actor, requestId])
})

test('preserves successful login status and session cookie behavior', async () => {
  const token = createSessionToken()
  const response = createResponse()
  const controller = createAuthController({
    async login() { return { token } },
  })

  await controller.login({
    validated: { body: { email: 'person@example.test', password: 'a password' } },
    requestId: 'server-generated-request-id',
  }, response, assert.fail)

  assert.equal(response.statusCode, 204)
  assert.equal(response.ended, true)
  assert.equal(response.headers['Cache-Control'], 'no-store')
  assert.match(response.headers['Set-Cookie'], new RegExp(`^${SESSION_COOKIE_NAME}=`))
  assert.match(response.headers['Set-Cookie'], /HttpOnly; SameSite=Lax/)
})
