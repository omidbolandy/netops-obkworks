import assert from 'node:assert/strict'
import test from 'node:test'
import { createDatabase } from '../../src/database/connection.js'
import { hashPassword } from '../../src/services/authService.js'
import { createUserManagementService } from '../../src/services/userManagementService.js'

const adminId = '00000000-0000-4000-8000-000000000001'
const targetId = '00000000-0000-4000-8000-000000000002'
const newUserId = '00000000-0000-4000-8000-000000000003'
const roleIds = Object.freeze({
  admin: '10000000-0000-4000-8000-000000000001',
  'network-engineer': '10000000-0000-4000-8000-000000000002',
  viewer: '10000000-0000-4000-8000-000000000003',
})
const actor = Object.freeze({ userId: adminId, role: 'admin' })
const requestId = '00000000-0000-4000-8000-000000000010'
const password = 'correct horse battery staple'
const passwordHash = '$argon2id$test-hash'

function createHarness({
  users = [{
    id: adminId,
    email: 'admin@example.test',
    display_name: 'Admin',
    role_id: roleIds.admin,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
  }],
  sessions = [],
  missingRoles = [],
  failAuditAction = null,
  isTrustedActor = (context) => context === actor,
} = {}) {
  const state = {
    users: structuredClone(users),
    credentials: [],
    sessions: structuredClone(sessions),
    audits: [],
  }
  const calls = []
  let transactionSnapshot
  let connectCount = 0
  let releaseCount = 0
  const roles = Object.entries(roleIds)
    .filter(([code]) => !missingRoles.includes(code))
    .map(([code, id]) => ({ code, id }))

  function roleForId(roleId) {
    return roles.find((role) => role.id === roleId)?.code
  }

  function safeUser(user) {
    return {
      id: user.id,
      email: user.email,
      display_name: user.display_name,
      role_code: roleForId(user.role_id),
      created_at: user.created_at,
      updated_at: user.updated_at,
    }
  }

  const client = {
    async query(text, values = []) {
      calls.push({ text, values })
      if (text === 'BEGIN') {
        transactionSnapshot = structuredClone(state)
        return { rows: [] }
      }
      if (text === 'COMMIT') return { rows: [] }
      if (text === 'ROLLBACK') {
        Object.assign(state, transactionSnapshot)
        return { rows: [] }
      }
      if (text.startsWith('SET TRANSACTION')) return { rows: [] }
      if (text.includes('pg_advisory_xact_lock')) return { rows: [] }
      if (/SELECT id FROM users WHERE id = \$1 FOR UPDATE/.test(text)) {
        return { rows: state.users.some((user) => user.id === values[0]) ? [{ id: values[0] }] : [] }
      }
      if (text.includes('SELECT 1 FROM users WHERE lower(btrim(email))')) {
        return {
          rows: state.users.some((user) => user.email.trim().toLowerCase() === values[0])
            ? [{ '?column?': 1 }]
            : [],
        }
      }
      if (text.includes('SELECT id, code FROM roles WHERE code = $1')) {
        const role = roles.find((entry) => entry.code === values[0])
        return { rows: role ? [role] : [] }
      }
      if (text.startsWith('INSERT INTO users')) {
        state.users.push({
          id: values[0],
          email: values[1],
          display_name: values[2],
          role_id: values[3],
          created_at: new Date(),
          updated_at: new Date(),
        })
        return { rows: [] }
      }
      if (text.startsWith('INSERT INTO user_credentials')) {
        state.credentials.push({
          user_id: values[0],
          password_hash: values[1],
          status: 'active',
        })
        return { rows: [] }
      }
      if (text.startsWith('INSERT INTO public.audit_logs')) {
        const action = text.includes('$2, NULL, $3') ? values[2] : values[3]
        if (action === failAuditAction) throw new Error('simulated Audit failure')
        state.audits.push({ action, values: [...values] })
        return { rows: [] }
      }
      if (text.includes('app_user.email') && text.includes('app_user.created_at')) {
        const user = state.users.find((entry) => entry.id === values[0])
        return { rows: user ? [safeUser(user)] : [] }
      }
      if (text.includes('SELECT app_user.id, role.code AS role_code')) {
        const user = state.users.find((entry) => entry.id === values[0])
        return {
          rows: user ? [{ id: user.id, role_code: roleForId(user.role_id) }] : [],
        }
      }
      if (text.startsWith('UPDATE users') && text.includes('SET display_name')) {
        const user = state.users.find((entry) => entry.id === values[1])
        if (!user) return { rows: [] }
        user.display_name = values[0]
        user.updated_at = new Date()
        return { rows: [{ id: user.id }] }
      }
      if (text.includes('SELECT count(*)::integer AS admin_count')) {
        return {
          rows: [{
            admin_count: state.users.filter((user) => roleForId(user.role_id) === 'admin').length,
          }],
        }
      }
      if (text.startsWith('UPDATE users') && text.includes('SET role_id')) {
        const user = state.users.find((entry) => entry.id === values[1])
        if (!user) return { rows: [] }
        user.role_id = values[0]
        user.updated_at = new Date()
        return { rows: [{ id: user.id }] }
      }
      if (text.startsWith('UPDATE user_sessions')) {
        const affected = state.sessions.filter(
          (session) => session.user_id === values[0] && session.revoked_at === null,
        )
        for (const session of affected) session.revoked_at = new Date()
        return { rows: affected.map((session) => ({ id: session.id })) }
      }
      throw new Error(`Unexpected fake query: ${text}`)
    },
    release() {
      releaseCount += 1
    },
  }

  const database = createDatabase({
    getDatabaseUrl: () => 'postgresql://not-used.invalid/database',
    createPool: () => ({
      async connect() {
        connectCount += 1
        return client
      },
      async end() {},
    }),
  })
  const service = createUserManagementService({
    integrityTransaction: database.withIntegrityTransaction,
    readOnlyTransaction: database.withReadOnlyTransaction,
    hash: async (value) => {
      assert.equal(value, password)
      return passwordHash
    },
    makeUserId: () => newUserId,
    isTrustedActor,
  })

  return {
    calls,
    client,
    database,
    releaseCount: () => releaseCount,
    connectCount: () => connectCount,
    service,
    state,
  }
}

function createInput(overrides = {}) {
  return {
    email: '  New.User@Example.Test ',
    displayName: ' New User ',
    roleCode: 'viewer',
    password,
    ...overrides,
  }
}

test('creates a canonicalized User and active Credential with Audit in one integrity transaction', async () => {
  const harness = createHarness()
  const { calls, service, state } = harness

  const created = await service.createUser(createInput(), actor, requestId)

  assert.equal(created.id, newUserId)
  assert.equal(created.email, 'new.user@example.test')
  assert.equal(created.displayName, 'New User')
  assert.equal(created.roleCode, 'viewer')
  assert.equal(Object.hasOwn(created, 'password'), false)
  assert.equal(Object.hasOwn(created, 'password_hash'), false)
  assert.deepEqual(state.credentials, [{
    user_id: newUserId,
    password_hash: passwordHash,
    status: 'active',
  }])
  assert.deepEqual(state.audits.map((entry) => entry.action), ['user.created'])
  assert.equal(state.audits[0].values[1], adminId)
  assert.equal(state.audits[0].values[4], newUserId)
  assert.equal(state.audits[0].values[5], requestId)
  assert.doesNotMatch(JSON.stringify(state.audits), new RegExp(passwordHash.replace('$', '\\$')))
  assert.doesNotMatch(JSON.stringify(state.audits), /correct horse battery staple/)

  const sql = calls.map((call) => call.text)
  const userLockIndex = sql.findIndex((statement) => statement.includes('FOR UPDATE'))
  assert.notEqual(userLockIndex, -1, JSON.stringify(sql))
  assert.ok(sql.indexOf('SET TRANSACTION ISOLATION LEVEL READ COMMITTED') < sql.indexOf(
    'SELECT pg_advisory_xact_lock($1, $2)',
  ))
  assert.ok(sql.indexOf('SELECT pg_advisory_xact_lock($1, $2)') < sql.indexOf(
    'SELECT 1 FROM users WHERE lower(btrim(email)) = $1 LIMIT 1',
  ))
  assert.ok(userLockIndex < sql.findIndex((statement) => statement.includes('INSERT INTO user_credentials')))
  assert.equal(harness.connectCount(), 1)
  assert.equal(harness.releaseCount(), 1)
  await harness.database.close()
})

test('rejects duplicate canonical Email and missing approved Role without writes', async () => {
  const duplicateHarness = createHarness()
  await assert.rejects(
    duplicateHarness.service.createUser(createInput({ email: 'ADMIN@example.test' }), actor),
    { code: 'USER_EMAIL_CONFLICT', statusCode: 409 },
  )
  assert.equal(duplicateHarness.state.users.length, 1)
  assert.equal(duplicateHarness.state.credentials.length, 0)
  await duplicateHarness.database.close()

  const missingRoleHarness = createHarness({ missingRoles: ['viewer'] })
  await assert.rejects(
    missingRoleHarness.service.createUser(createInput(), actor),
    { code: 'ROLE_NOT_FOUND', statusCode: 409 },
  )
  assert.equal(missingRoleHarness.state.users.length, 1)
  assert.equal(missingRoleHarness.state.credentials.length, 0)
  await missingRoleHarness.database.close()
})

test('rejects unsupported input fields, Role codes, and untrusted or non-Admin actors', async () => {
  const harness = createHarness()
  await assert.rejects(
    harness.service.createUser(createInput({ roleCode: 'owner' }), actor),
    { code: 'INVALID_ROLE_CODE' },
  )
  await assert.rejects(
    harness.service.createUser({ ...createInput(), actorUserId: targetId }, actor),
    { code: 'INVALID_USER_INPUT' },
  )
  await assert.rejects(
    harness.service.createUser(createInput(), { userId: adminId, role: 'admin' }),
    { code: 'AUTHENTICATION_REQUIRED' },
  )
  await assert.rejects(
    harness.service.createUser(createInput(), { userId: targetId, role: 'viewer' }),
    { code: 'AUTHENTICATION_REQUIRED' },
  )
  assert.equal(harness.connectCount(), 0)
  await harness.database.close()
})

test('updates only Display Name and writes profile Audit atomically', async () => {
  const harness = createHarness()
  const user = await harness.service.updateUserProfile(
    adminId,
    { displayName: '  Admin Two  ' },
    actor,
    requestId,
  )
  assert.equal(user.displayName, 'Admin Two')
  assert.equal(user.email, 'admin@example.test')
  assert.deepEqual(harness.state.audits.map((entry) => entry.action), ['user.profile_updated'])
  assert.equal(harness.state.audits[0].values[5], requestId)
  const updateQuery = harness.calls.find((call) => call.text.includes('SET display_name'))
  assert.deepEqual(updateQuery.values, ['Admin Two', adminId])

  await assert.rejects(
    harness.service.updateUserProfile(adminId, {
      displayName: 'Changed',
      email: 'forbidden@example.test',
    }, actor),
    { code: 'INVALID_PROFILE_INPUT' },
  )
  assert.equal(harness.state.users[0].email, 'admin@example.test')
  await harness.database.close()
})

test('changes Role, revokes all unrevoked Sessions, and audits previous/new Role', async () => {
  const harness = createHarness({
    users: [
      {
        id: adminId,
        email: 'admin@example.test',
        display_name: 'Admin',
        role_id: roleIds.admin,
        created_at: new Date(),
        updated_at: new Date(),
      },
      {
        id: targetId,
        email: 'second-admin@example.test',
        display_name: 'Second Admin',
        role_id: roleIds.admin,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ],
    sessions: [
      { id: 'session-one', user_id: targetId, revoked_at: null },
      { id: 'session-two', user_id: targetId, revoked_at: null },
    ],
  })

  const updated = await harness.service.changeUserRole(
    targetId,
    'viewer',
    actor,
    '00000000-0000-4000-8000-000000000013',
  )
  assert.equal(updated.roleCode, 'viewer')
  assert.equal(harness.state.sessions.every((session) => session.revoked_at instanceof Date), true)
  assert.deepEqual(
    harness.state.audits.map((entry) => entry.action),
    ['user.role_changed', 'auth.sessions.revoked'],
  )
  const roleAudit = harness.state.audits[0]
  assert.equal(roleAudit.values[6], 'User Role changed from admin to viewer.')
  assert.equal(roleAudit.values[1], adminId)
  assert.equal(harness.state.audits.filter(({ action }) => action === 'auth.sessions.revoked').length, 1)
  assert.ok(harness.state.audits.every(({ values }) =>
    values[5] === '00000000-0000-4000-8000-000000000013'))
  const sql = harness.calls.map((call) => call.text)
  assert.ok(sql.indexOf('SELECT pg_advisory_xact_lock($1, $2)') < sql.indexOf(
    'SELECT id FROM users WHERE id = $1 FOR UPDATE',
  ))
  const userLockIndex = sql.findIndex((statement) => statement.includes('FOR UPDATE'))
  assert.ok(userLockIndex >= 0)
  const adminCountIndex = sql.findIndex((statement) => statement.includes('SELECT count(*)::integer AS admin_count'))
  assert.ok(
    userLockIndex < adminCountIndex,
    JSON.stringify(sql),
  )
  await harness.database.close()
})

test('revokes every unrevoked target Session and audits only a positive count', async () => {
  const harness = createHarness({
    users: [
      {
        id: adminId,
        email: 'admin@example.test',
        display_name: 'Admin',
        role_id: roleIds.admin,
        created_at: new Date(),
        updated_at: new Date(),
      },
      {
        id: targetId,
        email: 'target@example.test',
        display_name: 'Target',
        role_id: roleIds.viewer,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ],
    sessions: [
      {
        id: 'expired-session',
        user_id: targetId,
        revoked_at: null,
        expires_at: new Date('2020-01-01T00:00:00.000Z'),
      },
      {
        id: 'idle-session',
        user_id: targetId,
        revoked_at: null,
        last_seen_at: new Date('2020-01-01T00:00:00.000Z'),
      },
      { id: 'current-target-session', user_id: targetId, revoked_at: null },
      {
        id: 'already-revoked-session',
        user_id: targetId,
        revoked_at: new Date('2026-01-01T00:00:00.000Z'),
      },
      { id: 'other-user-session', user_id: adminId, revoked_at: null },
    ],
  })

  assert.equal(await harness.service.revokeUserSessions(
    targetId,
    actor,
    '00000000-0000-4000-8000-000000000014',
  ), 3)
  assert.equal(await harness.service.revokeUserSessions(
    targetId,
    actor,
    '00000000-0000-4000-8000-000000000014',
  ), 0)
  assert.equal(
    harness.state.sessions.filter(({ user_id, revoked_at }) =>
      user_id === targetId && revoked_at === null).length,
    0,
  )
  assert.equal(harness.state.sessions.find(({ id }) =>
    id === 'other-user-session').revoked_at, null)
  assert.deepEqual(
    harness.state.audits.map(({ action }) => action),
    ['auth.sessions.revoked'],
  )
  assert.equal(harness.state.audits[0].values[5], '00000000-0000-4000-8000-000000000014')
  assert.equal(
    harness.calls.filter(({ text }) => text.includes('UPDATE user_sessions')).length,
    2,
  )
  const targetCheckIndex = harness.calls.findIndex(({ text }) =>
    text.includes('app_user.email') && text.includes('app_user.created_at'))
  const revokeIndex = harness.calls.findIndex(({ text }) => text.startsWith('UPDATE user_sessions'))
  assert.ok(targetCheckIndex >= 0)
  assert.ok(targetCheckIndex < revokeIndex)
  assert.equal(harness.calls[revokeIndex].values[0], targetId)
  await harness.database.close()
})

test('returns zero without Audit for an existing User with no unrevoked Sessions', async () => {
  const harness = createHarness({
    users: [
      {
        id: adminId,
        email: 'admin@example.test',
        display_name: 'Admin',
        role_id: roleIds.admin,
        created_at: new Date(),
        updated_at: new Date(),
      },
      {
        id: targetId,
        email: 'target@example.test',
        display_name: 'Target',
        role_id: roleIds.viewer,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ],
  })
  assert.equal(await harness.service.revokeUserSessions(targetId, actor), 0)
  assert.equal(harness.state.audits.length, 0)
  await harness.database.close()
})

test('rolls back target Session revocation when its Audit insert fails', async () => {
  const harness = createHarness({
    users: [
      {
        id: adminId,
        email: 'admin@example.test',
        display_name: 'Admin',
        role_id: roleIds.admin,
        created_at: new Date(),
        updated_at: new Date(),
      },
      {
        id: targetId,
        email: 'target@example.test',
        display_name: 'Target',
        role_id: roleIds.viewer,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ],
    sessions: [{ id: 'target-session', user_id: targetId, revoked_at: null }],
    failAuditAction: 'auth.sessions.revoked',
  })
  await assert.rejects(
    harness.service.revokeUserSessions(targetId, actor),
    { code: 'DATABASE_OPERATION_FAILED' },
  )
  assert.equal(harness.state.sessions[0].revoked_at, null)
  assert.equal(harness.state.audits.length, 0)
  await harness.database.close()
})

test('checks target existence inside the locked transaction before revocation', async () => {
  const harness = createHarness()
  await assert.rejects(
    harness.service.revokeUserSessions(targetId, actor),
    { code: 'USER_NOT_FOUND', statusCode: 404 },
  )
  assert.equal(
    harness.calls.some(({ text }) => text.startsWith('UPDATE user_sessions')),
    false,
  )
  assert.equal(harness.state.audits.length, 0)
  const lockIndex = harness.calls.findIndex(({ text }) => text.includes('FOR UPDATE'))
  const targetCheckIndex = harness.calls.findIndex(({ text }) =>
    text.includes('app_user.email') && text.includes('app_user.created_at'))
  assert.ok(lockIndex >= 0)
  assert.ok(targetCheckIndex > lockIndex)
  await harness.database.close()
})

test('rejects non-Admin Session revocation at the service boundary', async () => {
  const viewerActor = Object.freeze({ userId: adminId, role: 'viewer' })
  const harness = createHarness({
    isTrustedActor: (context) => context === viewerActor,
  })
  await assert.rejects(
    harness.service.revokeUserSessions(adminId, viewerActor),
    { code: 'FORBIDDEN', statusCode: 403 },
  )
  assert.equal(harness.connectCount(), 0)
  await harness.database.close()
})

test('prevents Admins from revoking all sessions of their own account', async () => {
  const harness = createHarness()
  await assert.rejects(
    harness.service.revokeUserSessions(adminId, actor),
    { code: 'SELF_SESSION_REVOCATION_NOT_ALLOWED', statusCode: 403 },
  )
  assert.equal(harness.connectCount(), 0)
  assert.equal(harness.state.audits.length, 0)
  await harness.database.close()
})

test('prevents demoting the final Admin before any mutation or Audit write', async () => {
  const harness = createHarness()
  await assert.rejects(
    harness.service.changeUserRole(adminId, 'viewer', actor),
    { code: 'LAST_ADMIN_PROTECTED', statusCode: 409 },
  )
  assert.equal(harness.state.users[0].role_id, roleIds.admin)
  assert.equal(harness.state.audits.length, 0)
  await harness.database.close()
})

test('rolls back User, Credential, profile, Role, and Session changes when required Audit fails', async () => {
  const createHarnessWithFailure = createHarness({ failAuditAction: 'user.created' })
  await assert.rejects(
    createHarnessWithFailure.service.createUser(createInput(), actor),
  )
  assert.equal(createHarnessWithFailure.state.users.length, 1)
  assert.equal(createHarnessWithFailure.state.credentials.length, 0)
  await createHarnessWithFailure.database.close()

  const profileHarness = createHarness({ failAuditAction: 'user.profile_updated' })
  await assert.rejects(
    profileHarness.service.updateUserProfile(adminId, { displayName: 'Changed' }, actor),
  )
  assert.equal(profileHarness.state.users[0].display_name, 'Admin')
  await profileHarness.database.close()

  const roleHarness = createHarness({
    users: [
      {
        id: adminId,
        email: 'admin@example.test',
        display_name: 'Admin',
        role_id: roleIds.admin,
        created_at: new Date(),
        updated_at: new Date(),
      },
      {
        id: targetId,
        email: 'viewer@example.test',
        display_name: 'Viewer',
        role_id: roleIds.viewer,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ],
    sessions: [{ id: 'session-one', user_id: targetId, revoked_at: null }],
    failAuditAction: 'user.role_changed',
  })
  await assert.rejects(roleHarness.service.changeUserRole(targetId, 'network-engineer', actor))
  assert.equal(roleHarness.state.users[1].role_id, roleIds.viewer)
  assert.equal(roleHarness.state.sessions[0].revoked_at, null)
  assert.equal(roleHarness.state.audits.length, 0)
  await roleHarness.database.close()

  const revokeAuditHarness = createHarness({
    users: [
      {
        id: adminId,
        email: 'admin@example.test',
        display_name: 'Admin',
        role_id: roleIds.admin,
        created_at: new Date(),
        updated_at: new Date(),
      },
      {
        id: targetId,
        email: 'viewer@example.test',
        display_name: 'Viewer',
        role_id: roleIds.viewer,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ],
    sessions: [{ id: 'session-one', user_id: targetId, revoked_at: null }],
    failAuditAction: 'auth.sessions.revoked',
  })
  await assert.rejects(
    revokeAuditHarness.service.changeUserRole(targetId, 'network-engineer', actor),
  )
  assert.equal(revokeAuditHarness.state.users[1].role_id, roleIds.viewer)
  assert.equal(revokeAuditHarness.state.sessions[0].revoked_at, null)
  assert.equal(revokeAuditHarness.state.audits.length, 0)
  await revokeAuditHarness.database.close()

  const noSessionHarness = createHarness({
    users: [
      {
        id: adminId,
        email: 'admin@example.test',
        display_name: 'Admin',
        role_id: roleIds.admin,
        created_at: new Date(),
        updated_at: new Date(),
      },
      {
        id: targetId,
        email: 'viewer@example.test',
        display_name: 'Viewer',
        role_id: roleIds.viewer,
        created_at: new Date(),
        updated_at: new Date(),
      },
    ],
  })
  await noSessionHarness.service.changeUserRole(targetId, 'network-engineer', actor)
  assert.deepEqual(
    noSessionHarness.state.audits.map(({ action }) => action),
    ['user.role_changed'],
  )
  await noSessionHarness.database.close()

})

test('uses the existing Argon2id password policy implementation', async () => {
  await assert.rejects(hashPassword('too-short'), { code: 'INVALID_PASSWORD' })
  const hash = await hashPassword(password)
  assert.match(hash, /^\$argon2id\$/)
  assert.notEqual(hash, password)
})
