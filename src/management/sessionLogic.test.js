import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canRevokeUserSessions,
  formatSessionTimestamp,
  getOtherSessions,
  getRevocationResultKey,
  getSessionViewState,
} from './sessionLogic.js'
import { translate } from '../i18n/translations.js'
import { managementPages, managementPageKeys } from '../router/managementPages.js'

test('session management is a role-accessible management page', () => {
  const page = managementPages.find(({ name }) => name === 'app-sessions')
  assert.deepEqual(page.allowedRoles, ['admin', 'network-engineer', 'viewer'])
  assert.equal(managementPageKeys['app-sessions'], 'sessions')
})

test('session listing identifies the current session and offers only other sessions for revocation', () => {
  const sessions = [
    { id: 'current', isCurrent: true },
    { id: 'other', isCurrent: false },
  ]

  assert.deepEqual(getOtherSessions([
    ...sessions,
    { id: 'unknown-current-state' },
  ]), [{ id: 'other', isCurrent: false }])
  assert.equal(canRevokeUserSessions('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001'), false)
  assert.equal(canRevokeUserSessions('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001'), true)
  assert.equal(canRevokeUserSessions(null, '00000000-0000-4000-8000-000000000001'), false)
})

test('session dates are formatted in the selected locale and invalid timestamps are handled safely', () => {
  const value = '2026-01-31T12:00:00.000Z'
  const english = formatSessionTimestamp(value, 'en')
  const persian = formatSessionTimestamp(value, 'fa')

  assert.ok(english)
  assert.ok(persian)
  assert.notEqual(english, persian)
  assert.equal(formatSessionTimestamp('not-a-date', 'en'), null)
})

test('session UI messages are localized in Persian and English', () => {
  const keys = [
    'management.sessionsDescription',
    'management.currentSession',
    'management.revokeSession',
    'management.revokeOtherSessions',
    'management.sessionErrors.sessionNotFound',
  ]
  for (const key of keys) {
    assert.notEqual(translate('en', key), key)
    assert.notEqual(translate('fa', key), key)
  }
})

test('bulk revocation reports both changed and zero-session outcomes', () => {
  assert.equal(getRevocationResultKey(2), 'sessionsRevokedCount')
  assert.equal(getRevocationResultKey(0), 'noSessionsToRevoke')
})

test('session page handles loading, empty, API error, and ready states', () => {
  assert.equal(getSessionViewState({ loading: true, error: '', sessions: [] }), 'loading')
  assert.equal(getSessionViewState({ loading: false, error: '', sessions: [] }), 'empty')
  assert.equal(getSessionViewState({ loading: false, error: 'Request failed', sessions: [] }), 'error')
  assert.equal(getSessionViewState({ loading: false, error: '', sessions: [{ id: 'one' }] }), 'ready')
})
