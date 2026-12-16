import { AppError } from '../utils/AppError.js'
import { withIntegrityTransaction } from '../database/connection.js'
import { writeAuditEventBestEffort } from '../services/auditWriter.js'
import { hasAuthenticatedSession, isTrustedAuthContext } from './requireSession.js'

export const APPLICATION_ROLES = Object.freeze([
  'admin',
  'network-engineer',
  'viewer',
])

const READ_ALL_ROLES = Object.freeze(['admin', 'network-engineer', 'viewer'])
const INVENTORY_WRITE_ROLES = Object.freeze(['admin', 'network-engineer'])
const ADMIN_ONLY = Object.freeze(['admin'])

const INVENTORY_ENTITIES = Object.freeze([
  'sites',
  'devices',
  'interfaces',
  'connections',
  'racks',
  'rackPlacements',
  'networkPrefixes',
  'ipAddresses',
  'interfaceIpAssignments',
  'vlans',
  'interfaceVlanMemberships',
])

function actions(readRoles, writeRoles = [], extraActions = {}) {
  return Object.freeze({
    read: Object.freeze([...readRoles]),
    ...(writeRoles.length > 0
      ? {
        create: Object.freeze([...writeRoles]),
        update: Object.freeze([...writeRoles]),
      }
      : {}),
    ...extraActions,
  })
}

const entityPermissions = Object.fromEntries(INVENTORY_ENTITIES.map((resource) => [
  resource,
  actions(
    READ_ALL_ROLES,
    INVENTORY_WRITE_ROLES,
    {
      ...(resource === 'sites' ? { deactivate: ADMIN_ONLY } : {}),
      ...(resource === 'devices' ? { setStatus: INVENTORY_WRITE_ROLES } : {}),
      ...(resource === 'interfaceVlanMemberships'
        ? { remove: INVENTORY_WRITE_ROLES }
        : {}),
    },
  ),
]))

// Route validators must still enforce immutable fields, ownership, integrity, and lifecycle rules.
const policy = Object.freeze({
  ...entityPermissions,
  inventory: actions(READ_ALL_ROLES),
  topology: actions(READ_ALL_ROLES),
  dashboard: actions(READ_ALL_ROLES),
  standardReports: actions(READ_ALL_ROLES),
  sensitiveReports: Object.freeze({}),
  deviceTypes: actions(READ_ALL_ROLES, ADMIN_ONLY, {
    deactivate: ADMIN_ONLY,
  }),
  devices: actions(READ_ALL_ROLES, INVENTORY_WRITE_ROLES, {
    setStatus: INVENTORY_WRITE_ROLES,
  }),
  sites: actions(READ_ALL_ROLES, INVENTORY_WRITE_ROLES, {
    deactivate: ADMIN_ONLY,
  }),
  users: Object.freeze({
    read: ADMIN_ONLY,
    provision: ADMIN_ONLY,
    update: ADMIN_ONLY,
    resetPassword: ADMIN_ONLY,
    revokeSessions: ADMIN_ONLY,
  }),
  roles: Object.freeze({
    read: ADMIN_ONLY,
    assign: ADMIN_ONLY,
  }),
  securitySettings: Object.freeze({
    read: ADMIN_ONLY,
    update: ADMIN_ONLY,
  }),
  auditLogs: Object.freeze({
    read: ADMIN_ONLY,
  }),
})

const ROLE_SET = new Set(APPLICATION_ROLES)
const AUTHENTICATION_REQUIRED = new AppError('Authentication is required', {
  statusCode: 401,
  code: 'AUTHENTICATION_REQUIRED',
})
const FORBIDDEN = new AppError('The requested operation is not permitted', {
  statusCode: 403,
  code: 'FORBIDDEN',
})

export function isAuthorized(role, resource, action) {
  if (!ROLE_SET.has(role) || typeof resource !== 'string' || typeof action !== 'string') {
    return false
  }

  if (!Object.hasOwn(policy, resource)) return false
  const resourcePolicy = policy[resource]
  if (!Object.hasOwn(resourcePolicy, action)) return false

  const allowedRoles = resourcePolicy[action]
  return Array.isArray(allowedRoles) && allowedRoles.includes(role)
}

export function createAuthorize(
  resource,
  action,
  {
    auditTransaction = withIntegrityTransaction,
    recordAudit = writeAuditEventBestEffort,
  } = {},
) {
  return async function authorize(request, _response, next) {
    if (
      !hasAuthenticatedSession(request)
      || typeof request.auth?.userId !== 'string'
      || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(request.auth.userId)
    ) {
      next(AUTHENTICATION_REQUIRED)
      return
    }

    if (!isAuthorized(request.auth.role, resource, action)) {
      if (isTrustedAuthContext(request.auth)) {
        const auditPromise = recordAudit(auditTransaction, {
          type: 'auth.authorization.denied',
          actorUserId: request.auth.userId,
          resourceId: null,
          requestId: request.requestId,
        })
        next(FORBIDDEN)
        await auditPromise
        return
      }
      next(FORBIDDEN)
      return
    }

    next()
  }
}
