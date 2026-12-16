const DEFAULT_LIMIT = 50
const MAX_LIMIT = 100
const MAX_SEARCH_LENGTH = 100
const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export function validateInventoryListQuery(query, { allowSiteId = true } = {}) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    return {
      value: undefined,
      issues: [{ field: 'query', message: 'Must be an object' }],
    }
  }

  const allowedFields = new Set([
    'limit',
    'offset',
    'search',
    ...(allowSiteId ? ['siteId'] : []),
  ])
  const issues = []
  if (Object.keys(query).some((key) => !allowedFields.has(key))) {
    issues.push({ field: 'query', message: 'Contains unsupported fields' })
  }

  function parseInteger(field, fallback, minimum, maximum = Number.MAX_SAFE_INTEGER) {
    if (!Object.hasOwn(query, field)) return fallback
    const raw = query[field]
    if (typeof raw !== 'string' || !/^(0|[1-9]\d*)$/.test(raw)) {
      issues.push({ field, message: 'Must be a nonnegative integer' })
      return fallback
    }

    const value = Number(raw)
    if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
      issues.push({
        field,
        message: maximum === MAX_LIMIT
          ? `Must be between ${minimum} and ${maximum}`
          : `Must be at least ${minimum}`,
      })
      return fallback
    }
    return value
  }

  const limit = parseInteger('limit', DEFAULT_LIMIT, 1, MAX_LIMIT)
  const offset = parseInteger('offset', 0, 0)
  let siteId
  if (Object.hasOwn(query, 'siteId')) {
    if (typeof query.siteId !== 'string' || !UUID_PATTERN.test(query.siteId)) {
      issues.push({ field: 'siteId', message: 'Must be a valid UUID' })
    } else {
      siteId = query.siteId.toLowerCase()
    }
  }
  let search = null
  if (Object.hasOwn(query, 'search')) {
    if (typeof query.search !== 'string') {
      issues.push({ field: 'search', message: 'Must be a string' })
    } else {
      search = query.search.trim()
      if (search.length > MAX_SEARCH_LENGTH) {
        issues.push({
          field: 'search',
          message: `Must be at most ${MAX_SEARCH_LENGTH} characters`,
        })
      }
      if (!search) search = null
    }
  }

  return {
    value: issues.length
      ? undefined
      : { limit, offset, search, ...(siteId ? { siteId } : {}) },
    issues,
  }
}

export function validateInventoryLookupQuery(query) {
  if (
    !query
    || typeof query !== 'object'
    || Array.isArray(query)
    || Object.keys(query).length
  ) {
    return {
      value: undefined,
      issues: [{ field: 'query', message: 'Contains unsupported fields' }],
    }
  }
  return { value: {}, issues: [] }
}

export function validateUnscopedInventoryListQuery(query) {
  return validateInventoryListQuery(query, { allowSiteId: false })
}
