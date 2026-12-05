import type { CatalogPlugin, ListInput, PluginSummary, SortKey } from './types'

export function toSummary(p: CatalogPlugin): PluginSummary {
  const { listings, marketplaceSource: _m, readmeUrl: _r, ...rest } = p
  return {
    ...rest,
    sourceLabels: listings.map((l) => l.label),
    official: listings.some((l) => l.official),
  }
}

export function sortOptions(plugins: CatalogPlugin[]): SortKey[] {
  const out: SortKey[] = ['name']
  if (plugins.some((p) => p.usageCount != null)) out.unshift('popular')
  if (plugins.some((p) => p.publishedAt)) out.push('recent')
  return out
}

function haystack(p: CatalogPlugin) {
  return [p.name, p.id, p.description, p.publisher, ...p.categories, ...(p.skills ?? []), ...(p.commands ?? [])]
    .join(' ')
    .toLowerCase()
}

/** Filter, sort and page the catalog. Pure: shared by the server function and the self-test. */
export function queryCatalog(plugins: CatalogPlugin[], input: ListInput) {
  const tokens = (input.q ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  let list = plugins.filter((p) => {
    if (input.category === 'connectors' && !p.capabilities.includes('mcp')) return false
    if (input.category === 'skills' && !p.capabilities.includes('skills')) return false
    if (input.compat && !p.compatibility.includes(input.compat)) return false
    if (input.verified && p.verified !== true) return false
    if (tokens.length) {
      const h = haystack(p)
      if (!tokens.every((t) => h.includes(t))) return false
    }
    return true
  })

  const byName = (a: CatalogPlugin, b: CatalogPlugin) => a.name.localeCompare(b.name)
  const sort = input.sort && sortOptions(plugins).includes(input.sort) ? input.sort : 'name'
  if (sort === 'popular') list = list.sort((a, b) => (b.usageCount ?? -1) - (a.usageCount ?? -1) || byName(a, b))
  else if (sort === 'recent') list = list.sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '') || byName(a, b))
  else list = list.sort(byName)

  const offset = Math.max(0, input.offset ?? 0)
  const limit = Math.min(100, Math.max(1, input.limit ?? 24))
  const page = list.slice(offset, offset + limit)
  return {
    items: page.map(toSummary),
    total: list.length,
    nextOffset: offset + limit < list.length ? offset + limit : null,
  }
}
