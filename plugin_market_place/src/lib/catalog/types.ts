// Shared catalog model. Safe to import from client and server.

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json }

export type PluginType = 'connector' | 'skill' | 'plugin'
export type Compatibility = 'claude' | 'claude-code'
export type Capability = 'mcp' | 'skills' | 'commands' | 'agents' | 'hooks' | 'lsp'
export type CategoryFilter = 'all' | 'connectors' | 'skills'
export type SortKey = 'name' | 'popular' | 'recent'

export interface Person {
  name: string
  email?: string
  url?: string
}

/** One marketplace that lists the plugin, with the untouched manifest entry. */
export interface SourceRef {
  id: string
  label: string
  repo: string
  official: boolean
  /** Link to the plugin's code (repo folder or external repo). */
  sourceUrl?: string
  raw: Json
}

export interface CatalogPlugin {
  id: string
  name: string
  description: string
  type: PluginType
  author?: Person
  publisher?: string
  /** No public source publishes verification data yet; stays undefined rather than guessed. */
  verified?: boolean
  iconUrl?: string
  marketplaceSource: SourceRef
  listings: SourceRef[]
  version?: string
  capabilities: Capability[]
  /** False when the plugin lives in an external repo whose folders we could not list. */
  componentsIndexed: boolean
  skills?: string[]
  tools?: string[]
  commands?: string[]
  agents?: string[]
  mcpServers?: string[]
  lspServers?: string[]
  compatibility: Compatibility[]
  categories: string[]
  homepage?: string
  license?: string
  usageCount?: number
  publishedAt?: string
  updatedAt?: string
  /** Raw URL of the README, when known; read on demand for the detail page. */
  readmeUrl?: string
}

export type PluginSummary = Omit<CatalogPlugin, 'listings' | 'marketplaceSource' | 'readmeUrl'> & {
  sourceLabels: string[]
  official: boolean
}

export interface SourceStatus {
  id: string
  label: string
  repo: string
  official: boolean
  entries: number
  skipped: number
  lastSuccessAt?: string
  lastError?: string
  lastErrorAt?: string
}

export interface ListInput {
  q?: string
  category?: CategoryFilter
  compat?: Compatibility
  verified?: boolean
  sort?: SortKey
  offset?: number
  limit?: number
}

export interface ListResult {
  items: PluginSummary[]
  total: number
  nextOffset: number | null
  sortOptions: SortKey[]
  verifiedAvailable: boolean
  fetchedAt: string
  sources: SourceStatus[]
}

export interface RefreshResult {
  ok: boolean
  added: number
  updated: number
  removed: number
  fetchedAt: string
  sources: SourceStatus[]
}
