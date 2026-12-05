import { notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

import { getCatalog, getReadme, refreshCatalog } from './catalog.server'
import { queryCatalog, sortOptions } from './query'
import type { CatalogPlugin, ListResult, RefreshResult } from './types'

export const listInputSchema = z.object({
  q: z.string().max(200).optional(),
  category: z.enum(['all', 'connectors', 'skills']).optional(),
  compat: z.enum(['claude', 'claude-code']).optional(),
  verified: z.boolean().optional(),
  sort: z.enum(['name', 'popular', 'recent']).optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(100).optional(),
})

export const listPlugins = createServerFn({ method: 'GET' })
  .validator(listInputSchema)
  .handler(async ({ data }): Promise<ListResult> => {
    const { plugins, fetchedAt, sources } = await getCatalog()
    return {
      ...queryCatalog(plugins, data),
      sortOptions: sortOptions(plugins),
      verifiedAvailable: plugins.some((p) => p.verified != null),
      fetchedAt,
      sources,
    }
  })

export const getPlugin = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.string().min(1).max(200) }))
  .handler(async ({ data }): Promise<CatalogPlugin> => {
    const { plugins } = await getCatalog()
    const plugin = plugins.find((p) => p.id === data.id)
    if (!plugin) throw notFound()
    return plugin
  })

export const getPluginReadme = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.string().min(1).max(200) }))
  .handler(async ({ data }): Promise<string | null> => {
    const { plugins } = await getCatalog()
    const url = plugins.find((p) => p.id === data.id)?.readmeUrl
    return url ? getReadme(url) : null
  })

export const refreshPluginCatalog = createServerFn({ method: 'POST' }).handler(
  (): Promise<RefreshResult> => refreshCatalog(),
)
