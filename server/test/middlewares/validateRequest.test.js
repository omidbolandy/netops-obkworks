import assert from 'node:assert/strict'
import test from 'node:test'
import { validateRequest } from '../../src/middlewares/validateRequest.js'
import { ValidationError } from '../../src/utils/AppError.js'

test('validates body, params, and query before assigning normalized values', () => {
  const request = {
    body: { name: 'Router 1' },
    params: { siteId: 'site-1' },
    query: { page: '2' },
  }
  let nextCalled = false
  const middleware = validateRequest({
    body: (body) => ({ value: { name: body.name.trim() }, issues: [] }),
    params: (params) => ({ value: params, issues: [] }),
    query: (query) => ({ value: { page: Number(query.page) }, issues: [] }),
  })

  middleware(request, {}, (error) => {
    assert.equal(error, undefined)
    nextCalled = true
  })

  assert.equal(nextCalled, true)
  assert.deepEqual(request.validated, {
    body: { name: 'Router 1' },
    params: { siteId: 'site-1' },
    query: { page: 2 },
  })
})

test('rejects invalid input before downstream logic and reports source fields', () => {
  const request = { body: { name: '' } }
  let receivedError
  const middleware = validateRequest({
    body: () => ({
      value: undefined,
      issues: [{ field: 'name', message: 'Required' }],
    }),
  })

  middleware(request, {}, (error) => {
    receivedError = error
  })

  assert.ok(receivedError instanceof ValidationError)
  assert.deepEqual(receivedError.details.issues, [
    { source: 'body', field: 'name', message: 'Required' },
  ])
  assert.equal(request.validated, undefined)
})

test('rejects invalid validator configuration at setup time', () => {
  assert.throws(() => validateRequest({ headers: () => ({ value: {}, issues: [] }) }), TypeError)
})

test('forwards validator failures to centralized error handling', () => {
  const failure = new Error('validator failure')
  let receivedError
  const middleware = validateRequest({
    query: () => {
      throw failure
    },
  })

  middleware({ query: {} }, {}, (error) => {
    receivedError = error
  })

  assert.equal(receivedError, failure)
})
