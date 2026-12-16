import { randomUUID } from 'node:crypto'
import { createDatabaseRepository } from './databaseRepository.js'

const ID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const ROLE_CODES = new Set(['admin', 'network-engineer', 'viewer'])

const EVENT_DEFINITIONS = Object.freeze({
  'auth.login.succeeded': Object.freeze({
    action: 'auth.login.succeeded',
    resourceType: 'user',
    summary: 'Successful authentication.',
  }),
  'auth.login.failed': Object.freeze({
    action: 'auth.login.failed',
    resourceType: 'authentication',
    summary: 'Authentication failed.',
  }),
  'auth.authorization.denied': Object.freeze({
    action: 'auth.authorization.denied',
    resourceType: 'authorization',
    summary: 'Authenticated request was denied.',
  }),
  'auth.logout.succeeded': Object.freeze({
    action: 'auth.logout.succeeded',
    resourceType: 'user_session',
    summary: 'Current session revoked.',
  }),
  'auth.sessions.revoked': Object.freeze({
    action: 'auth.sessions.revoked',
    resourceType: 'user',
    summary: 'Session revocation processed.',
  }),
  'auth.password.changed': Object.freeze({
    action: 'auth.password.changed',
    resourceType: 'user',
    summary: 'Credential password changed.',
  }),
  'user.created': Object.freeze({
    action: 'user.created',
    resourceType: 'user',
    summary: 'User account created.',
  }),
  'user.profile_updated': Object.freeze({
    action: 'user.profile_updated',
    resourceType: 'user',
    summary: 'User profile updated.',
  }),
  'user.role_changed': Object.freeze({
    action: 'user.role_changed',
    resourceType: 'user',
  }),
  'device_type.created': Object.freeze({
    action: 'device_type.created',
    resourceType: 'device_type',
    summary: 'Device Type created.',
  }),
  'device_type.updated': Object.freeze({
    action: 'device_type.updated',
    resourceType: 'device_type',
    summary: 'Device Type updated.',
  }),
  'device_type.deactivated': Object.freeze({
    action: 'device_type.deactivated',
    resourceType: 'device_type',
    summary: 'Device Type deactivated.',
  }),
  'site.created': Object.freeze({
    action: 'site.created',
    resourceType: 'site',
    summary: 'Site created.',
  }),
  'site.updated': Object.freeze({
    action: 'site.updated',
    resourceType: 'site',
    summary: 'Site updated.',
  }),
  'site.deactivated': Object.freeze({
    action: 'site.deactivated',
    resourceType: 'site',
    summary: 'Site deactivated.',
  }),
  'device.created': Object.freeze({
    action: 'device.created',
    resourceType: 'device',
    summary: 'Device created.',
  }),
  'device.updated': Object.freeze({
    action: 'device.updated',
    resourceType: 'device',
    summary: 'Device updated.',
  }),
  'device.status_changed': Object.freeze({
    action: 'device.status_changed',
    resourceType: 'device',
    summary: 'Device status changed.',
  }),
  'interface.created': Object.freeze({
    action: 'interface.created',
    resourceType: 'interface',
    summary: 'Interface created.',
  }),
  'interface.updated': Object.freeze({
    action: 'interface.updated',
    resourceType: 'interface',
    summary: 'Interface updated.',
  }),
  'connection.created': Object.freeze({
    action: 'connection.created',
    resourceType: 'connection',
    summary: 'Physical Connection created.',
  }),
  'connection.updated': Object.freeze({
    action: 'connection.updated',
    resourceType: 'connection',
    summary: 'Physical Connection updated.',
  }),
  'connection.ended': Object.freeze({
    action: 'connection.ended',
    resourceType: 'connection',
    summary: 'Physical Connection ended.',
  }),
  'vlan.created': Object.freeze({
    action: 'vlan.created',
    resourceType: 'vlan',
    summary: 'VLAN created.',
  }),
  'vlan.updated': Object.freeze({
    action: 'vlan.updated',
    resourceType: 'vlan',
    summary: 'VLAN updated.',
  }),
  'interface_vlan_membership.created': Object.freeze({
    action: 'interface_vlan_membership.created',
    resourceType: 'interface_vlan_membership',
    summary: 'Interface VLAN Membership created.',
  }),
  'interface_vlan_membership.updated': Object.freeze({
    action: 'interface_vlan_membership.updated',
    resourceType: 'interface_vlan_membership',
    summary: 'Interface VLAN Membership updated.',
  }),
  'interface_vlan_membership.removed': Object.freeze({
    action: 'interface_vlan_membership.removed',
    resourceType: 'interface_vlan_membership',
    summary: 'Interface VLAN Membership removed.',
  }),
  'rack.created': Object.freeze({
    action: 'rack.created',
    resourceType: 'rack',
    summary: 'Rack created.',
  }),
  'rack.updated': Object.freeze({
    action: 'rack.updated',
    resourceType: 'rack',
    summary: 'Rack updated.',
  }),
  'rack_placement.created': Object.freeze({
    action: 'rack_placement.created',
    resourceType: 'rack_placement',
    summary: 'Rack Placement created.',
  }),
  'rack_placement.ended': Object.freeze({
    action: 'rack_placement.ended',
    resourceType: 'rack_placement',
    summary: 'Rack Placement ended.',
  }),
  'network_prefix.created': Object.freeze({
    action: 'network_prefix.created',
    resourceType: 'network_prefix',
    summary: 'Network Prefix created.',
  }),
  'network_prefix.updated': Object.freeze({
    action: 'network_prefix.updated',
    resourceType: 'network_prefix',
    summary: 'Network Prefix updated.',
  }),
  'network_prefix.replaced': Object.freeze({
    action: 'network_prefix.replaced',
    resourceType: 'network_prefix',
    summary: 'Network Prefix replaced.',
  }),
  'network_prefix.retired': Object.freeze({
    action: 'network_prefix.retired',
    resourceType: 'network_prefix',
    summary: 'Network Prefix retired.',
  }),
  'ip_address.created': Object.freeze({
    action: 'ip_address.created',
    resourceType: 'ip_address',
    summary: 'IP Address created.',
  }),
  'ip_address.updated': Object.freeze({
    action: 'ip_address.updated',
    resourceType: 'ip_address',
    summary: 'IP Address updated.',
  }),
  'interface_ip_assignment.created': Object.freeze({
    action: 'interface_ip_assignment.created',
    resourceType: 'interface_ip_assignment',
    summary: 'Interface IP Assignment created.',
  }),
  'interface_ip_assignment.released': Object.freeze({
    action: 'interface_ip_assignment.released',
    resourceType: 'interface_ip_assignment',
    summary: 'Interface IP Assignment released.',
  }),
})

export const AUDIT_ACTIONS = Object.freeze([
  ...Object.keys(EVENT_DEFINITIONS),
  'auth.initial_admin_bootstrap',
])

function isValidId(value, nullable = false) {
  return nullable && value === null
    ? true
    : typeof value === 'string' && ID_PATTERN.test(value)
}

export function createAuditRepository(client, { makeId = randomUUID } = {}) {
  const repository = createDatabaseRepository(client)

  async function insertAuditRecord(definition, { actorUserId, actorLabel, resourceId, requestId }) {
    const auditId = makeId()
    if (!isValidId(auditId)) throw new TypeError('Audit ID generator returned an invalid ID')

    if (actorLabel === null) {
      await repository.query(
        `INSERT INTO public.audit_logs (
           id, occurred_at, actor_user_id, actor_label, action, resource_type,
           resource_id, request_id, summary
         ) VALUES (
           $1, clock_timestamp(), $2, NULL, $3, $4, $5, $6, $7
         )`,
        [
          auditId,
          actorUserId,
          definition.action,
          definition.resourceType,
          resourceId,
          requestId,
          definition.summary,
        ],
      )
      return
    }

    await repository.query(
      `INSERT INTO public.audit_logs (
         id, occurred_at, actor_user_id, actor_label, action, resource_type,
         resource_id, request_id, summary
       ) VALUES (
         $1, clock_timestamp(), $2, $3, $4, $5, $6, $7, $8
       )`,
      [
        auditId,
        actorUserId,
        actorLabel,
        definition.action,
        definition.resourceType,
        resourceId,
        requestId,
        definition.summary,
      ],
    )
  }

  function assertEventObject(event, allowedKeys) {
    if (
      !event
      || typeof event !== 'object'
      || Array.isArray(event)
      || (Object.getPrototypeOf(event) !== Object.prototype && Object.getPrototypeOf(event) !== null)
    ) {
      throw new TypeError('An audit event object is required')
    }

    if (Reflect.ownKeys(event).some((key) => typeof key !== 'string' || !allowedKeys.has(key))) {
      throw new TypeError('Audit event contains unsupported fields')
    }
  }

  async function insertAuditEvent(event) {
    assertEventObject(event, new Set([
      'type',
      'actorUserId',
      'resourceId',
      'requestId',
      'previousRoleCode',
      'newRoleCode',
    ]))

    let definition = EVENT_DEFINITIONS[event.type]
    if (
      !Object.hasOwn(EVENT_DEFINITIONS, event.type)
      || event.type === 'auth.initial_admin_bootstrap'
      || (event.type === 'auth.login.failed'
        ? event.actorUserId !== null || event.resourceId !== null
        : !isValidId(event.actorUserId))
      || !isValidId(event.resourceId, event.type === 'auth.login.failed'
        || event.type === 'auth.authorization.denied')
      || !isValidId(event.requestId, true)
    ) {
      throw new TypeError('Audit event data is invalid')
    }

    if (event.type === 'user.role_changed') {
      if (
        !ROLE_CODES.has(event.previousRoleCode)
        || !ROLE_CODES.has(event.newRoleCode)
        || event.previousRoleCode === event.newRoleCode
      ) {
        throw new TypeError('Role change audit data is invalid')
      }
      definition = {
        ...definition,
        summary: `User Role changed from ${event.previousRoleCode} to ${event.newRoleCode}.`,
      }
    } else if (
      Object.hasOwn(event, 'previousRoleCode')
      || Object.hasOwn(event, 'newRoleCode')
    ) {
      throw new TypeError('Role change fields are only valid for Role change events')
    }

    await insertAuditRecord(definition, {
      actorUserId: event.actorUserId,
      actorLabel: null,
      resourceId: event.resourceId,
      requestId: event.requestId,
    })
  }

  return Object.freeze({ insertAuditEvent })
}
