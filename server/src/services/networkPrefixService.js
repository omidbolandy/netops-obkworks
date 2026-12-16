import { randomUUID } from 'node:crypto'
import ipaddr from 'ipaddr.js'
import {
  withIntegrityTransaction,
  withReadOnlyTransaction,
} from '../database/connection.js'
import { isTrustedAuthContext } from '../middlewares/requireSession.js'
import { createNetworkPrefixRepository } from '../repositories/networkPrefixRepository.js'
import { AppError } from '../utils/AppError.js'
import { writeAuditEvent } from './auditWriter.js'

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function inconsistentNetworkPrefix() {
  return new AppError('Network Prefix relationship data is inconsistent', {
    statusCode: 500,
    code: 'NETWORK_PREFIX_INTEGRITY_ERROR',
  })
}

function toSafeNetworkPrefix(row) {
  if (
    typeof row.site_id !== 'string'
    || typeof row.site_code !== 'string'
    || typeof row.site_display_name !== 'string'
    || (row.parent_prefix_id === null
      ? row.parent_prefix_value !== null
      : typeof row.parent_prefix_id !== 'string'
        || typeof row.parent_prefix_value !== 'string')
  ) {
    throw inconsistentNetworkPrefix()
  }

  return Object.freeze({
    id: row.id,
    site: Object.freeze({
      id: row.site_id,
      code: row.site_code,
      displayName: row.site_display_name,
      isActive: row.site_is_active,
    }),
    parentPrefix: row.parent_prefix_id === null
      ? null
      : Object.freeze({
        id: row.parent_prefix_id,
        prefix: row.parent_prefix_value,
      }),
    prefix: row.prefix,
    retiredAt: row.retired_at,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })
}

function normalizeNetworkPrefixValue(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError('A valid IPv4 or IPv6 CIDR prefix is required.', {
      statusCode: 422,
      code: 'INVALID_NETWORK_PREFIX',
    })
  }

  const trimmed = value.trim()
  try {
    const [parsed, prefixLength] = ipaddr.parseCIDR(trimmed)
    const network = parsed.kind() === 'ipv4'
      ? ipaddr.IPv4.networkAddressFromCIDR(trimmed)
      : ipaddr.IPv6.networkAddressFromCIDR(trimmed)
    return `${network.toString()}/${prefixLength}`
  } catch {
    throw new AppError('A valid IPv4 or IPv6 CIDR prefix is required.', {
      statusCode: 422,
      code: 'INVALID_NETWORK_PREFIX',
    })
  }
}

function strictlyContainsNetworkPrefix(parentPrefix, childPrefix) {
  let parent
  let child
  try {
    parent = ipaddr.parseCIDR(parentPrefix)
    child = ipaddr.parseCIDR(childPrefix)
  } catch {
    throw inconsistentNetworkPrefix()
  }

  return parent[0].kind() === child[0].kind()
    && parent[1] < child[1]
    && child[0].match(parent)
}

function mapNetworkPrefixCommitError(error) {
  if (error?.code === '23514') {
    const constraint = error.constraint
    if (constraint === 'ck_network_prefix_parent_containment' || constraint === 'ck_network_prefix_acyclic') {
      return new AppError('The selected parent Prefix is invalid for this Prefix.', {
        statusCode: 409,
        code: 'PREFIX_PARENT_INVALID',
      })
    }
    if (constraint === 'ck_network_prefix_unrelated_overlap') {
      return new AppError('The Prefix hierarchy is invalid for the selected Site.', {
        statusCode: 409,
        code: 'PREFIX_OVERLAP',
      })
    }
    if (constraint === 'ck_ip_address_current_prefix_containment') {
      return new AppError('The Prefix does not contain the provided address range.', {
        statusCode: 409,
        code: 'IP_ADDRESS_OUTSIDE_PREFIX',
      })
    }
    if (constraint === 'ck_network_prefixes_history_retained') {
      return new AppError('Prefix history cannot be changed by deletion or truncation.', {
        statusCode: 409,
        code: 'PREFIX_HAS_DEPENDENCIES',
      })
    }
    if (constraint === 'ck_used_network_prefix_immutable') {
      return new AppError('This Prefix cannot be changed; use a replacement operation instead.', {
        statusCode: 409,
        code: 'PREFIX_REPLACEMENT_REQUIRED',
      })
    }
  }
  return undefined
}

export function createNetworkPrefixService({
  readOnlyTransaction = withReadOnlyTransaction,
  integrityTransaction = withIntegrityTransaction,
  writeAudit = writeAuditEvent,
  isTrustedActor = isTrustedAuthContext,
  makePrefixId = randomUUID,
} = {}) {
  function requireInventoryWriter(actorContext) {
    if (!isTrustedActor(actorContext)) {
      throw new AppError('Authentication is required', {
        statusCode: 401,
        code: 'AUTHENTICATION_REQUIRED',
      })
    }
    if (!['admin', 'network-engineer'].includes(actorContext.role)) {
      throw new AppError('The requested operation is not permitted', {
        statusCode: 403,
        code: 'FORBIDDEN',
      })
    }
  }

  function invalidInput(message, code = 'INVALID_NETWORK_PREFIX_INPUT') {
    return new AppError(message, { statusCode: 422, code })
  }

  function assertInputObject(value, allowedKeys) {
    if (
      !value
      || typeof value !== 'object'
      || Array.isArray(value)
      || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
      || Reflect.ownKeys(value).some((key) => typeof key !== 'string' || !allowedKeys.has(key))
    ) {
      throw invalidInput('Request contains unsupported fields.')
    }
  }

  function runIntegrityTransaction(operation) {
    return integrityTransaction(operation, { mapCommitError: mapNetworkPrefixCommitError })
  }

  async function listNetworkPrefixes() {
    const rows = await readOnlyTransaction((transaction) =>
      createNetworkPrefixRepository(transaction).listNetworkPrefixes())
    return Object.freeze(rows.map(toSafeNetworkPrefix))
  }

  async function listNetworkPrefixesPage(options) {
    const result = await readOnlyTransaction((transaction) =>
      createNetworkPrefixRepository(transaction).listNetworkPrefixesPage(options))
    return {
      items: Object.freeze(result.rows.map(toSafeNetworkPrefix)),
      total: result.total,
    }
  }

  async function getNetworkPrefix(prefixId) {
    if (typeof prefixId !== 'string' || !UUID_PATTERN.test(prefixId)) {
      throw new AppError('Network Prefix ID is invalid', {
        statusCode: 422,
        code: 'INVALID_NETWORK_PREFIX_ID',
      })
    }

    const row = await readOnlyTransaction((transaction) =>
      createNetworkPrefixRepository(transaction).findNetworkPrefixById(prefixId))
    if (!row) {
      throw new AppError('Network Prefix was not found', {
        statusCode: 404,
        code: 'NETWORK_PREFIX_NOT_FOUND',
      })
    }
    return toSafeNetworkPrefix(row)
  }

  async function createNetworkPrefix(input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    assertInputObject(input, new Set(['siteId', 'prefix', 'parentPrefixId', 'description']))
    if (typeof input.siteId !== 'string' || !UUID_PATTERN.test(input.siteId)) {
      throw invalidInput('A valid Site ID is required.', 'INVALID_NETWORK_PREFIX_SITE_ID')
    }
    if (typeof input.prefix !== 'string' || !input.prefix.trim()) {
      throw invalidInput('A valid CIDR prefix is required.', 'INVALID_NETWORK_PREFIX')
    }
    if (Object.hasOwn(input, 'parentPrefixId') && input.parentPrefixId !== null && (typeof input.parentPrefixId !== 'string' || !UUID_PATTERN.test(input.parentPrefixId))) {
      throw invalidInput('A valid parent Prefix ID is required.', 'INVALID_NETWORK_PREFIX_PARENT_ID')
    }
    if (Object.hasOwn(input, 'description') && input.description !== null && typeof input.description !== 'string') {
      throw invalidInput('Prefix description must be a string or null.', 'INVALID_NETWORK_PREFIX_DESCRIPTION')
    }

    const id = makePrefixId()
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      throw new TypeError('Network Prefix ID generator returned an invalid ID')
    }
    const normalizedPrefix = normalizeNetworkPrefixValue(input.prefix)

    return runIntegrityTransaction(async (transaction) => {
      const repository = createNetworkPrefixRepository(transaction)
      const site = await repository.findSiteForPrefixCreate(input.siteId)
      if (!site) {
        throw new AppError('The selected Site was not found.', {
          statusCode: 422,
          code: 'NETWORK_PREFIX_SITE_NOT_FOUND',
        })
      }
      if (!site.is_active) {
        throw new AppError('The selected Site is inactive.', {
          statusCode: 409,
          code: 'SITE_INACTIVE',
        })
      }

      let parentPrefix = null
      if (input.parentPrefixId) {
        parentPrefix = await repository.findParentPrefixForCreate(input.siteId, input.parentPrefixId)
        if (!parentPrefix) {
          throw new AppError('The selected parent Prefix was not found.', {
            statusCode: 422,
            code: 'PREFIX_PARENT_INVALID',
          })
        }
        if (parentPrefix.retired_at !== null) {
          throw new AppError('The selected parent Prefix is retired.', {
            statusCode: 409,
            code: 'PREFIX_ALREADY_RETIRED',
          })
        }
      }

      const created = await repository.createNetworkPrefix({
        id,
        siteId: input.siteId,
        parentPrefixId: input.parentPrefixId ?? null,
        prefix: normalizedPrefix,
        description: input.description ?? null,
      })
      if (!created) {
        throw new AppError('Network Prefix could not be created.', {
          statusCode: 500,
          code: 'NETWORK_PREFIX_CREATE_FAILED',
        })
      }

      await writeAudit(transaction, {
        type: 'network_prefix.created',
        actorUserId: actorContext.userId,
        resourceId: id,
        requestId,
      })
      return toSafeNetworkPrefix(created)
    })
  }

  async function updateNetworkPrefix(prefixId, input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    if (typeof prefixId !== 'string' || !UUID_PATTERN.test(prefixId)) {
      throw new AppError('Network Prefix ID is invalid', {
        statusCode: 422,
        code: 'INVALID_NETWORK_PREFIX_ID',
      })
    }
    assertInputObject(input, new Set(['description']))
    if (Object.hasOwn(input, 'description') && input.description !== null && typeof input.description !== 'string') {
      throw invalidInput('Prefix description must be a string or null.', 'INVALID_NETWORK_PREFIX_DESCRIPTION')
    }

    return runIntegrityTransaction(async (transaction) => {
      const repository = createNetworkPrefixRepository(transaction)
      const current = await repository.findNetworkPrefixForUpdate(prefixId)
      if (!current) throw new AppError('Network Prefix was not found', { statusCode: 404, code: 'NETWORK_PREFIX_NOT_FOUND' })
      if (current.description === input.description || (current.description === null && input.description === null)) {
        return toSafeNetworkPrefix(await repository.findNetworkPrefixById(prefixId))
      }
      const updated = await repository.updateNetworkPrefixDescription(prefixId, input.description ?? null)
      if (updated) {
        await writeAudit(transaction, {
          type: 'network_prefix.updated',
          actorUserId: actorContext.userId,
          resourceId: prefixId,
          requestId,
        })
        return toSafeNetworkPrefix(updated)
      }
      return toSafeNetworkPrefix(await repository.findNetworkPrefixById(prefixId))
    })
  }

  async function retireNetworkPrefix(prefixId, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    if (typeof prefixId !== 'string' || !UUID_PATTERN.test(prefixId)) {
      throw new AppError('Network Prefix ID is invalid', {
        statusCode: 422,
        code: 'INVALID_NETWORK_PREFIX_ID',
      })
    }

    return runIntegrityTransaction(async (transaction) => {
      const repository = createNetworkPrefixRepository(transaction)
      const current = await repository.findRetireStatus(prefixId)
      if (!current) {
        throw new AppError('Network Prefix was not found', {
          statusCode: 404,
          code: 'NETWORK_PREFIX_NOT_FOUND',
        })
      }
      if (current.retired_at !== null) {
        throw new AppError('The Prefix is already retired.', {
          statusCode: 409,
          code: 'PREFIX_ALREADY_RETIRED',
        })
      }
      if (current.has_children || current.has_ip_addresses) {
        throw new AppError('The Prefix has dependent Prefixes or IP Addresses.', {
          statusCode: 409,
          code: 'PREFIX_HAS_DEPENDENCIES',
        })
      }
      const retired = await repository.retireNetworkPrefix(prefixId)
      if (!retired) {
        throw new AppError('The Prefix is already retired.', {
          statusCode: 409,
          code: 'PREFIX_ALREADY_RETIRED',
        })
      }
      await writeAudit(transaction, {
        type: 'network_prefix.retired',
        actorUserId: actorContext.userId,
        resourceId: prefixId,
        requestId,
      })
      return toSafeNetworkPrefix(retired)
    })
  }

  async function replaceNetworkPrefix(prefixId, input, actorContext, requestId = null) {
    requireInventoryWriter(actorContext)
    if (typeof prefixId !== 'string' || !UUID_PATTERN.test(prefixId)) {
      throw new AppError('Network Prefix ID is invalid', {
        statusCode: 422,
        code: 'INVALID_NETWORK_PREFIX_ID',
      })
    }
    assertInputObject(input, new Set(['prefix', 'parentPrefixId', 'description']))
    if (typeof input.prefix !== 'string' || !input.prefix.trim()) {
      throw invalidInput('A valid replacement CIDR prefix is required.', 'INVALID_NETWORK_PREFIX')
    }
    if (Object.hasOwn(input, 'parentPrefixId') && input.parentPrefixId !== null && (typeof input.parentPrefixId !== 'string' || !UUID_PATTERN.test(input.parentPrefixId))) {
      throw invalidInput('A valid parent Prefix ID is required.', 'INVALID_NETWORK_PREFIX_PARENT_ID')
    }
    if (Object.hasOwn(input, 'description') && input.description !== null && typeof input.description !== 'string') {
      throw invalidInput('Prefix description must be a string or null.', 'INVALID_NETWORK_PREFIX_DESCRIPTION')
    }

    const normalizedReplacement = normalizeNetworkPrefixValue(input.prefix)

    return runIntegrityTransaction(async (transaction) => {
      const repository = createNetworkPrefixRepository(transaction)
      const original = await repository.findNetworkPrefixForUpdate(prefixId)
      if (!original) {
        throw new AppError('Network Prefix was not found', {
          statusCode: 404,
          code: 'NETWORK_PREFIX_NOT_FOUND',
        })
      }
      if (original.retired_at !== null) {
        throw new AppError('The Prefix is already retired.', {
          statusCode: 409,
          code: 'PREFIX_ALREADY_RETIRED',
        })
      }

      const children = await repository.findDirectChildrenForReplacement(
        original.site_id,
        prefixId,
      )
      for (const child of children) {
        if (
          child.site_id !== original.site_id
          || !strictlyContainsNetworkPrefix(normalizedReplacement, child.prefix)
        ) {
          throw new AppError('The replacement Prefix must strictly contain every direct child Prefix.', {
            statusCode: 409,
            code: 'PREFIX_PARENT_INVALID',
          })
        }
      }

      let parentPrefix = null
      if (input.parentPrefixId) {
        parentPrefix = await repository.findParentPrefixForCreate(original.site_id, input.parentPrefixId)
        if (!parentPrefix) {
          throw new AppError('The selected parent Prefix was not found.', {
            statusCode: 422,
              code: 'PREFIX_PARENT_INVALID',
          })
        }
        if (parentPrefix.retired_at !== null) {
          throw new AppError('The selected parent Prefix is retired.', {
            statusCode: 409,
            code: 'PREFIX_ALREADY_RETIRED',
          })
        }
      }

      const replacementId = makePrefixId()
      if (typeof replacementId !== 'string' || !UUID_PATTERN.test(replacementId)) {
        throw new TypeError('Network Prefix ID generator returned an invalid ID')
      }
      const replaced = await repository.replaceNetworkPrefix({
        originalPrefixId: prefixId,
        replacementPrefixId: replacementId,
        newSiteId: original.site_id,
        newParentPrefixId: input.parentPrefixId ?? null,
        replacementPrefix: normalizedReplacement,
        description: input.description ?? null,
      })
      if (!replaced) {
        throw new AppError('The Prefix replacement could not be completed.', {
          statusCode: 500,
          code: 'NETWORK_PREFIX_REPLACEMENT_FAILED',
        })
      }

      await writeAudit(transaction, {
        type: 'network_prefix.replaced',
        actorUserId: actorContext.userId,
        resourceId: prefixId,
        requestId,
      })
      return {
        originalPrefix: toSafeNetworkPrefix(await repository.findNetworkPrefixById(prefixId)),
        replacementPrefix: toSafeNetworkPrefix(replaced),
        replacementPrefixId: replacementId,
      }
    })
  }

  return Object.freeze({
    listNetworkPrefixes,
    listNetworkPrefixesPage,
    getNetworkPrefix,
    createNetworkPrefix,
    updateNetworkPrefix,
    retireNetworkPrefix,
    replaceNetworkPrefix,
  })
}

export const networkPrefixService = createNetworkPrefixService()
