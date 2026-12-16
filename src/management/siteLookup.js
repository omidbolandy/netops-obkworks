export function createSiteLookup(fetchSites) {
  let sites = null
  let request = null
  let generation = 0

  async function load({ force = false } = {}) {
    if (sites && !force) return sites
    if (request && !force) return request.promise

    const requestGeneration = ++generation
    if (force) sites = null
    const promise = Promise.resolve()
      .then(fetchSites)
      .then((result) => {
        if (!Array.isArray(result)) throw new Error('invalid-site-lookup-response')
        if (requestGeneration === generation) sites = result
        return result
      })
      .finally(() => {
        if (request?.generation === requestGeneration) request = null
      })

    request = { generation: requestGeneration, promise }
    return promise
  }

  function invalidate() {
    generation += 1
    sites = null
    request = null
  }

  return Object.freeze({ load, invalidate })
}

export async function runSiteMutationWithRefresh(mutate, afterMutation, refresh) {
  await mutate()
  afterMutation()
  try {
    await refresh()
    return { refreshError: null }
  } catch (refreshError) {
    return { refreshError }
  }
}

export function getSharedSiteOptions(sites) {
  if (!Array.isArray(sites)) throw new Error('invalid-site-lookup-response')
  return sites
    .filter((site) => site?.isActive !== false)
    .map((site) => {
      if (typeof site.id !== 'string' || typeof site.displayName !== 'string') {
        throw new Error('invalid-site-lookup-record')
      }
      return { value: site.id, label: site.displayName }
    })
}
