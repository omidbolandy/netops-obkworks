export async function executePaginatedList(repository, {
  fields,
  from,
  orderBy,
  searchExpressions,
  siteFilter,
  options,
}) {
  const conditions = []
  const values = []
  if (options.siteId !== undefined) {
    if (typeof siteFilter !== 'string' || !siteFilter) {
      throw new TypeError('Site filtering must be configured for this inventory list')
    }
    values.push(options.siteId)
    conditions.push(siteFilter.replaceAll('$siteId', `$${values.length}`))
  }

  const search = options.search
  if (search) {
    values.push(`%${search}%`)
    const searchParameter = `$${values.length}`
    conditions.push(`(${searchExpressions
      .map((expression) => expression.replaceAll('$1', searchParameter))
      .join(' OR ')})`)
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const countResult = await repository.query(
    `SELECT COUNT(*) AS total
     ${from}
     ${where}`,
    values,
  )

  const limitParameter = values.length + 1
  const offsetParameter = limitParameter + 1
  const result = await repository.query(
    `SELECT ${fields}
     ${from}
     ${where}
     ORDER BY ${orderBy}
     LIMIT $${limitParameter} OFFSET $${offsetParameter}`,
    [...values, options.limit, options.offset],
  )

  return {
    rows: result.rows,
    total: Number(countResult.rows[0]?.total ?? 0),
  }
}
