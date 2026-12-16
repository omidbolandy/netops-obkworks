import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canonicalizeEmail,
  createCsrfToken,
  createSessionToken,
  csrfTokensMatch,
  digestSessionToken,
  passwordPolicyError,
  readSessionCookie,
  serializeClearedSessionCookie,
  serializeSessionCookie,
  SESSION_COOKIE_NAME,
} from '../../src/utils/authentication.js'

test('canonicalizes email by trimming and lowercasing', () => {
  assert.equal(canonicalizeEmail('  Person@Example.Test  '), 'person@example.test')
  assert.equal(canonicalizeEmail('not an email'), null)
  assert.equal(canonicalizeEmail(null), null)
})

test('enforces password character and UTF-8 byte limits without composition rules', () => {
  assert.match(passwordPolicyError('short'), /12 characters/)
  assert.equal(passwordPolicyError('abcdefghijkl'), null)
  assert.equal(passwordPolicyError('🙂'.repeat(12)), null)
  assert.match(passwordPolicyError('🙂'.repeat(257)), /1024 UTF-8 bytes/)
  assert.equal(passwordPolicyError('abcdefghijkl123!'), null)
  assert.match(passwordPolicyError('\uD800'.repeat(12)), /well-formed Unicode/)
})

test('creates a 32-byte opaque token and stores only its SHA-256 digest', () => {
  const token = createSessionToken()
  const digest = digestSessionToken(token)

  assert.equal(Buffer.from(token, 'base64url').length, 32)
  assert.equal(digest.length, 32)
  assert.notEqual(digest.toString('base64url'), token)
  assert.equal(digestSessionToken('not-a-session-token'), null)
})

test('creates session-bound CSRF proof and compares it in constant-time helper', () => {
  const first = createSessionToken()
  const second = createSessionToken()
  const proof = createCsrfToken(first)

  assert.equal(typeof proof, 'string')
  assert.equal(csrfTokensMatch(proof, createCsrfToken(first)), true)
  assert.equal(csrfTokensMatch(proof, createCsrfToken(second)), false)
  assert.equal(csrfTokensMatch(proof, undefined), false)
})

test('reads exactly one valid session cookie and rejects duplicate or malformed values', () => {
  const token = createSessionToken()
  const request = { headers: { cookie: `other=value; ${SESSION_COOKIE_NAME}=${token}` } }

  assert.equal(readSessionCookie(request), token)
  assert.equal(readSessionCookie({
    headers: { cookie: `${SESSION_COOKIE_NAME}=${token}; ${SESSION_COOKIE_NAME}=${token}` },
  }), null)
  assert.equal(readSessionCookie({
    headers: { cookie: `${SESSION_COOKIE_NAME}=invalid` },
  }), null)
})

test('sets and clears the __Host cookie with matching secure attributes', () => {
  const token = createSessionToken()
  const cookie = serializeSessionCookie(token, new Date('2026-11-12T12:00:00.000Z'))
  const cleared = serializeClearedSessionCookie()

  for (const value of [cookie, cleared]) {
    assert.match(value, /^__Host-obk_session=/)
    assert.match(value, /; Path=\//)
    assert.match(value, /; Secure/)
    assert.match(value, /; HttpOnly/)
    assert.match(value, /; SameSite=Lax/)
    assert.doesNotMatch(value, /; Domain=/i)
  }
  assert.match(cookie, /Max-Age=28800/)
  assert.match(cleared, /Max-Age=0/)
})
