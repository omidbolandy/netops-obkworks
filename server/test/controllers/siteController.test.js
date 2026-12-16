import assert from 'node:assert/strict'
import test from 'node:test'
import { createSiteController } from '../../src/controllers/siteController.js'
import { setApiNoStore } from '../../src/middlewares/apiCachePolicy.js'

const siteId = '00000000-0000-4000-8000-000000000001'
const requestId = '00000000-0000-4000-8000-000000000010'

test('returns the Sites collection envelope', async () => {
  const sites = [{ id: siteId, code: 'HEAD-OFFICE' }]
  const controller = createSiteController({
    async listSites() { return sites },
  })
  let statusCode
  let responseBody
  const response = {
    setHeader() {},
    status(value) { statusCode = value; return this },
    json(value) { responseBody = value },
  }
  let forwardedError

  await controller.listSites({}, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  assert.equal(statusCode, 200)
  assert.deepEqual(responseBody, { sites })
})

test('returns a Site detail response and forwards failures', async () => {
  const site = { id: siteId, code: 'HEAD-OFFICE' }
  const controller = createSiteController({
    async getSite(id) {
      assert.equal(id, siteId)
      return site
    },
  })
  const response = {
    setHeader() {},
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { site }) },
  }
  let forwardedError

  await controller.getSite({
    validated: { params: { siteId } },
  }, response, (error) => { forwardedError = error })
  assert.equal(forwardedError, undefined)

  const failure = new Error('test failure')
  const failedController = createSiteController({
    async getSite() { throw failure },
  })
  const failedResponse = {
    setHeader() {},
    status() { assert.fail('Failed requests must not send a success response') },
    json() { assert.fail('Failed requests must not send a response body') },
  }
  await failedController.getSite({
    validated: { params: { siteId } },
  }, failedResponse, (error) => { forwardedError = error })
  assert.equal(forwardedError, failure)
})

test('returns Create, Update, and Deactivate Site envelopes with trusted Actor context', async () => {
  const actor = Object.freeze({
    userId: '00000000-0000-4000-8000-000000000002',
    role: 'network-engineer',
  })
  const site = { id: siteId, code: 'BRANCH-1', displayName: 'Branch One' }
  const calls = []
  const controller = createSiteController({
    async createSite(...args) { calls.push(['create', ...args]); return site },
    async updateSite(...args) { calls.push(['update', ...args]); return site },
    async deactivateSite(...args) { calls.push(['deactivate', ...args]); return site },
  })

  const responseForTest = () => ({
    headers: {},
    setHeader(name, value) { this.headers[name] = value },
    statusCode: undefined,
    body: undefined,
    status(statusCode) { this.statusCode = statusCode; return this },
    json(body) { this.body = body; return this },
  })

  const createResponse = responseForTest()
  setApiNoStore({ path: '/api/v1/sites' }, createResponse, () => {})
  await controller.createSite({
    validated: { body: { code: 'BRANCH-1', displayName: 'Branch One' } },
    auth: actor,
    requestId,
  }, createResponse, assert.fail)
  assert.equal(createResponse.statusCode, 201)
  assert.deepEqual(createResponse.body, { site })
  assert.equal(createResponse.headers['Cache-Control'], 'no-store')

  const updateResponse = responseForTest()
  setApiNoStore({ path: `/api/v1/sites/${siteId}` }, updateResponse, () => {})
  await controller.updateSite({
    validated: { params: { siteId }, body: { displayName: 'Branch One' } },
    auth: actor,
    requestId,
  }, updateResponse, assert.fail)
  assert.equal(updateResponse.statusCode, 200)
  assert.deepEqual(updateResponse.body, { site })
  assert.equal(updateResponse.headers['Cache-Control'], 'no-store')

  const deactivateResponse = responseForTest()
  setApiNoStore({ path: `/api/v1/sites/${siteId}/deactivate` }, deactivateResponse, () => {})
  await controller.deactivateSite({
    validated: { params: { siteId } },
    auth: Object.freeze({ ...actor, role: 'admin' }),
    requestId,
  }, deactivateResponse, assert.fail)
  assert.equal(deactivateResponse.statusCode, 200)
  assert.deepEqual(deactivateResponse.body, { site })
  assert.equal(deactivateResponse.headers['Cache-Control'], 'no-store')
  assert.deepEqual(calls, [
    ['create', { code: 'BRANCH-1', displayName: 'Branch One' }, actor, requestId],
    ['update', siteId, { displayName: 'Branch One' }, actor, requestId],
    ['deactivate', siteId, { userId: actor.userId, role: 'admin' }, requestId],
  ])
})
