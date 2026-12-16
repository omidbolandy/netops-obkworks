import assert from 'node:assert/strict'
import test from 'node:test'
import { createInterfaceVlanMembershipController } from '../../src/controllers/interfaceVlanMembershipController.js'

const membershipId = '00000000-0000-4000-8000-000000000001'

test('returns Membership collection envelope', async () => {
  const interfaceVlanMemberships = [{ id: membershipId }]
  const controller = createInterfaceVlanMembershipController({
    async listInterfaceVlanMemberships() { return interfaceVlanMemberships },
  })
  let statusCode
  let responseBody
  const response = {
    setHeader() {},
    status(value) { statusCode = value; return this },
    json(value) { responseBody = value },
  }
  let forwardedError

  await controller.listInterfaceVlanMemberships({}, response, (error) => {
    forwardedError = error
  })

  assert.equal(forwardedError, undefined)
  assert.equal(statusCode, 200)
  assert.deepEqual(responseBody, { interfaceVlanMemberships })
})

test('returns Membership detail and forwards service errors', async () => {
  const interfaceVlanMembership = { id: membershipId }
  const controller = createInterfaceVlanMembershipController({
    async getInterfaceVlanMembership(id) {
      assert.equal(id, membershipId)
      return interfaceVlanMembership
    },
  })
  const response = {
    setHeader() {},
    status(value) { assert.equal(value, 200); return this },
    json(value) { assert.deepEqual(value, { interfaceVlanMembership }) },
  }
  let forwardedError

  await controller.getInterfaceVlanMembership({
    validated: { params: { membershipId } },
  }, response, (error) => { forwardedError = error })

  assert.equal(forwardedError, undefined)
  const failure = new Error('test failure')
  const failedController = createInterfaceVlanMembershipController({
    async getInterfaceVlanMembership() { throw failure },
  })
  await failedController.getInterfaceVlanMembership({
    validated: { params: { membershipId } },
  }, {
    setHeader() {},
    status() { assert.fail('Failed requests must not send a success response') },
    json() { assert.fail('Failed requests must not send a response body') },
  }, (error) => { forwardedError = error })
  assert.equal(forwardedError, failure)
})

test('returns the established write envelopes and empty Remove response', async () => {
  const membership = { id: membershipId }
  const controller = createInterfaceVlanMembershipController({
    async createInterfaceVlanMembership(input, actor) {
      assert.deepEqual(input, { membershipMode: 'access' })
      assert.equal(actor.role, 'admin')
      return membership
    },
    async updateInterfaceVlanMembership(id, input) {
      assert.equal(id, membershipId)
      assert.deepEqual(input, { membershipMode: 'native' })
      return membership
    },
    async removeInterfaceVlanMembership(id) {
      assert.equal(id, membershipId)
    },
  })
  const request = {
    validated: {
      params: { membershipId },
      body: { membershipMode: 'access' },
    },
    auth: { role: 'admin' },
  }
  let statusCode
  let responseBody
  const response = {
    status(value) { statusCode = value; return this },
    json(value) { responseBody = value },
    end() { responseBody = undefined },
  }
  let forwardedError

  await controller.createInterfaceVlanMembership(request, response, (error) => {
    forwardedError = error
  })
  assert.equal(statusCode, 201)
  assert.deepEqual(responseBody, { interfaceVlanMembership: membership })

  request.validated.body = { membershipMode: 'native' }
  await controller.updateInterfaceVlanMembership(request, response, (error) => {
    forwardedError = error
  })
  assert.equal(statusCode, 200)
  assert.deepEqual(responseBody, { interfaceVlanMembership: membership })

  await controller.removeInterfaceVlanMembership(request, response, (error) => {
    forwardedError = error
  })
  assert.equal(statusCode, 204)
  assert.equal(responseBody, undefined)
  assert.equal(forwardedError, undefined)
})
