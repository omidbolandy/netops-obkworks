const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export function validateTopologyQuery(query) {
  if (!query || typeof query !== 'object' || Array.isArray(query)) {
    return {
      value: undefined,
      issues: [{ field: 'query', message: 'Must be an object' }],
    }
  }

  const unsupported = Object.keys(query).filter((key) => key !== 'siteId')
  if (unsupported.length > 0) {
    return {
      value: undefined,
      issues: unsupported.map((field) => ({ field, message: 'Unsupported query parameter' })),
    }
  }

  if (!Object.hasOwn(query, 'siteId')) {
    return { value: {}, issues: [] }
  }

  if (typeof query.siteId !== 'string' || !UUID_PATTERN.test(query.siteId)) {
    return {
      value: undefined,
      issues: [{ field: 'siteId', message: 'Must be a valid UUID' }],
    }
  }

  return { value: { siteId: query.siteId.toLowerCase() }, issues: [] }
}
