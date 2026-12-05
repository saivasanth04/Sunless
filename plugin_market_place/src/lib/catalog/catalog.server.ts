// Server-only: fetches public marketplace manifests from GitHub, normalizes and caches them.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'

import type {
  Capability,
  CatalogPlugin,
  Compatibility,
  Json,
  Person,
  RefreshResult,
  SourceRef,
  SourceStatus,
} from './types'

interface SourceConfig {
  id: string
  label: string
  repo: string
  branch: string
  official: boolean
  compatibility: Compatibility[]
}

// Public Anthropic marketplace repos. The reference directory links its "View source" to the first one.
// The knowledge-work README states it is "Built for Claude Cowork, also compatible with Claude Code".
export const SOURCES: SourceConfig[] = [
  {
    id: 'claude-plugins-official',
    label: 'Official Claude Code catalog',
    repo: 'anthropics/claude-plugins-official',
    branch: 'main',
    official: true,
    compatibility: ['claude-code'],
  },
  {
    id: 'knowledge-work-plugins',
    label: 'Knowledge Work plugins',
    repo: 'anthropics/knowledge-work-plugins',
    branch: 'main',
    official: true,
    compatibility: ['claude', 'claude-code'],
  },
]

const TTL_MS = 60 * 60 * 1000
const TIMEOUT_MS = 10_000
const CACHE_FILE = process.env.CATALOG_CACHE_FILE ?? path.join(process.cwd(), '.cache', 'plugin-catalog.json')

// ---------- manifest validation ----------

const personSchema = z.union([
  z.string().transform((name) => ({ name })),
  z.object({ name: z.string(), email: z.string().optional(), url: z.string().optional() }),
])
const strList = z.union([z.string().transform((s) => [s]), z.array(z.string())])

const sourceSchema = z.union([
  z.string(),
  z.looseObject({
    source: z.string(),
    url: z.string().optional(),
    repo: z.string().optional(),
    path: z.string().optional(),
    ref: z.string().optional(),
    sha: z.string().optional(),
  }),
])

const entrySchema = z.looseObject({
  name: z.string().min(1),
  displayName: z.string().optional(),
  description: z.string().optional(),
  version: z.string().optional(),
  author: personSchema.optional(),
  category: z.string().optional(),
  tags: z.array(z.string()).optional(),
  keywords: z.array(z.string()).optional(),
  homepage: z.string().optional(),
  license: z.string().optional(),
  source: sourceSchema,
  skills: strList.optional(),
  commands: strList.optional(),
  agents: strList.optional(),
  mcpServers: z.unknown().optional(),
  lspServers: z.unknown().optional(),
})
type Entry = z.infer<typeof entrySchema>

const marketplaceSchema = z.looseObject({
  name: z.string(),
  owner: z.looseObject({ name: z.string() }).optional(),
  plugins: z.array(z.unknown()),
})

const pluginJsonSchema = z.looseObject({
  name: z.string().optional(),
  version: z.string().optional(),
  description: z.string().optional(),
  author: personSchema.optional(),
  homepage: z.string().optional(),
  license: z.string().optional(),
  keywords: z.array(z.string()).optional(),
  skills: strList.optional(),
  commands: strList.optional(),
  agents: strList.optional(),
  mcpServers: z.unknown().optional(),
  lspServers: z.unknown().optional(),
})
type PluginJson = z.infer<typeof pluginJsonSchema>

// ---------- fetching ----------

async function fetchText(url: string): Promise<string | null> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'user-agent': 'plugin-directory' },
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`)
  return res.text()
}

async function fetchJson(url: string): Promise<unknown> {
  const text = await fetchText(url)
  return text == null ? null : JSON.parse(text)
}

/** Optional file: missing or malformed yields null instead of failing the whole source. */
async function optionalJson(url: string): Promise<unknown> {
  try {
    return await fetchJson(url)
  } catch {
    return null
  }
}

async function mapLimit<T, TResult>(items: T[], limit: number, fn: (t: T) => Promise<TResult>): Promise<TResult[]> {
  const out: TResult[] = new Array(items.length)
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++
        out[idx] = await fn(items[idx])
      }
    }),
  )
  return out
}

// ---------- normalization ----------

function namesOf(value: unknown): string[] {
  if (!value) return []
  if (typeof value === 'string') return [value.replace(/\.json$/, '').split('/').pop() || value]
  if (Array.isArray(value)) return value.flatMap(namesOf)
  if (typeof value === 'object') {
    const v = value as Record<string, unknown>
    return Object.keys(v.mcpServers && typeof v.mcpServers === 'object' ? v.mcpServers : v)
  }
  return []
}

const baseName = (p: string) => p.replace(/\/+$/, '').split('/').pop()!.replace(/\.md$/, '')
const uniq = (xs: (string | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))]
const nonEmpty = (xs: string[]) => (xs.length ? xs : undefined)

interface Located {
  /** raw.githubusercontent.com base for the plugin folder, with trailing slash */
  rawBase?: string
  sourceUrl?: string
  owner?: string
  inRepoPath?: string
}

function locate(entry: Entry, src: SourceConfig): Located {
  const s = entry.source
  if (typeof s === 'string') {
    const p = s.replace(/^\.\//, '').replace(/\/+$/, '')
    return {
      inRepoPath: p,
      rawBase: `https://raw.githubusercontent.com/${src.repo}/${src.branch}/${p ? p + '/' : ''}`,
      sourceUrl: `https://github.com/${src.repo}/tree/${src.branch}/${p}`,
    }
  }
  const repo =
    s.repo ?? s.url?.match(/^https:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/)?.[1] ?? undefined
  if (!repo) return { sourceUrl: s.url }
  const ref = s.sha ?? s.ref ?? 'HEAD'
  const sub = s.path ? s.path.replace(/^\.\//, '').replace(/\/+$/, '') : ''
  return {
    owner: repo.split('/')[0],
    rawBase: `https://raw.githubusercontent.com/${repo}/${ref}/${sub ? sub + '/' : ''}`,
    sourceUrl: `https://github.com/${repo}${sub ? `/tree/${s.ref ?? s.sha ?? 'HEAD'}/${sub}` : ''}`,
  }
}

interface TreeIndex {
  has: (p: string) => boolean
  under: (prefix: string) => string[]
}

function indexTree(paths: string[]): TreeIndex {
  const set = new Set(paths)
  return { has: (p) => set.has(p), under: (prefix) => paths.filter((p) => p.startsWith(prefix)) }
}

export function normalize(
  entry: Entry,
  src: SourceConfig,
  loc: Located,
  pj: PluginJson | null,
  mcp: unknown,
  tree: TreeIndex | null,
): CatalogPlugin {
  let skills = [...namesOf(entry.skills), ...namesOf(pj?.skills)].map(baseName)
  let commands = [...namesOf(entry.commands), ...namesOf(pj?.commands)].map(baseName)
  let agents = [...namesOf(entry.agents), ...namesOf(pj?.agents)].map(baseName)
  let hooks = false
  let readme = false
  const indexed = loc.inRepoPath != null && tree != null
  if (indexed) {
    const root = loc.inRepoPath ? loc.inRepoPath + '/' : ''
    const files = tree.under(root).map((f) => f.slice(root.length))
    for (const f of files) {
      const m = f.match(/^skills\/(.+)\/SKILL\.md$/)
      if (m) skills.push(baseName(m[1]))
      if (/^commands\/.+\.md$/.test(f)) commands.push(f.slice('commands/'.length, -3))
      if (/^agents\/.+\.md$/.test(f)) agents.push(f.slice('agents/'.length, -3))
      if (f === 'hooks/hooks.json') hooks = true
      if (f === 'README.md') readme = true
    }
  }
  skills = uniq(skills)
  commands = uniq(commands)
  agents = uniq(agents)
  const mcpServers = uniq([...namesOf(mcp), ...namesOf(entry.mcpServers), ...namesOf(pj?.mcpServers)])
  const lspServers = uniq([...namesOf(entry.lspServers), ...namesOf(pj?.lspServers)])

  const capabilities: Capability[] = []
  if (mcpServers.length) capabilities.push('mcp')
  if (skills.length) capabilities.push('skills')
  if (commands.length) capabilities.push('commands')
  if (agents.length) capabilities.push('agents')
  if (hooks) capabilities.push('hooks')
  if (lspServers.length) capabilities.push('lsp')

  const author: Person | undefined = entry.author ?? pj?.author
  const ref: SourceRef = {
    id: src.id,
    label: src.label,
    repo: src.repo,
    official: src.official,
    sourceUrl: loc.sourceUrl,
    raw: entry as Json,
  }
  return {
    id: entry.name,
    name: entry.displayName ?? entry.name,
    description: entry.description ?? pj?.description ?? '',
    type: mcpServers.length ? 'connector' : skills.length ? 'skill' : 'plugin',
    author,
    publisher: author?.name ?? loc.owner,
    iconUrl: loc.owner ? `https://github.com/${loc.owner}.png?size=96` : undefined,
    marketplaceSource: ref,
    listings: [ref],
    version: pj?.version ?? entry.version,
    capabilities,
    componentsIndexed: indexed,
    skills: nonEmpty(skills),
    commands: nonEmpty(commands),
    agents: nonEmpty(agents),
    mcpServers: nonEmpty(mcpServers),
    lspServers: nonEmpty(lspServers),
    compatibility: [...src.compatibility],
    categories: uniq([entry.category, ...(entry.tags ?? []), ...(entry.keywords ?? []), ...(pj?.keywords ?? [])]),
    homepage: entry.homepage ?? pj?.homepage,
    license: entry.license ?? pj?.license,
    readmeUrl: loc.rawBase && (readme || !indexed) ? loc.rawBase + 'README.md' : undefined,
  }
}

async function fetchSource(src: SourceConfig, memo: Map<string, Promise<unknown>>) {
  const mpRaw = await fetchJson(
    `https://raw.githubusercontent.com/${src.repo}/${src.branch}/.claude-plugin/marketplace.json`,
  )
  const mp = marketplaceSchema.parse(mpRaw)
  // One API call per source; unauthenticated limit is 60/hour, so failure only degrades component indexing.
  const treeRaw = (await optionalJson(
    `https://api.github.com/repos/${src.repo}/git/trees/${src.branch}?recursive=1`,
  )) as { tree?: { path: string }[] } | null
  const tree = treeRaw?.tree ? indexTree(treeRaw.tree.map((t) => t.path)) : null

  let skipped = 0
  const entries: Entry[] = []
  for (const raw of mp.plugins) {
    const r = entrySchema.safeParse(raw)
    if (r.success) entries.push(r.data)
    else skipped++
  }

  const once = (url: string) => {
    if (!memo.has(url)) memo.set(url, optionalJson(url))
    return memo.get(url)!
  }

  const plugins = await mapLimit(entries, 16, async (entry) => {
    const loc = locate(entry, src)
    let pj: PluginJson | null = null
    let mcp: unknown = null
    if (loc.rawBase) {
      const root = loc.inRepoPath != null ? (loc.inRepoPath ? loc.inRepoPath + '/' : '') : null
      // For in-repo plugins the tree tells us which files exist; skip requests for missing ones.
      const want = (f: string) => root == null || !tree || tree.has(root + f)
      const [pjRaw, mcpRaw] = await Promise.all([
        want('.claude-plugin/plugin.json') ? once(loc.rawBase + '.claude-plugin/plugin.json') : null,
        want('.mcp.json') ? once(loc.rawBase + '.mcp.json') : null,
      ])
      const parsed = pluginJsonSchema.safeParse(pjRaw)
      pj = parsed.success ? parsed.data : null
      mcp = mcpRaw
    }
    return normalize(entry, src, loc, pj, mcp, tree)
  })
  return { plugins, skipped }
}

// ---------- merge + cache ----------

interface SourceState {
  status: SourceStatus
  plugins: CatalogPlugin[]
}

interface Snapshot {
  fetchedAt: string
  sources: Record<string, SourceState>
}

export function merge(snapshot: Snapshot): CatalogPlugin[] {
  const byId = new Map<string, CatalogPlugin>()
  for (const src of SOURCES) {
    for (const p of (snapshot.sources[src.id] as SourceState | undefined)?.plugins ?? []) {
      const prev = byId.get(p.id)
      if (!prev) {
        byId.set(p.id, { ...p, listings: [...p.listings], compatibility: [...p.compatibility] })
        continue
      }
      // Earlier sources win on conflicting fields; later sources only add listings and compatibility.
      prev.listings.push(...p.listings)
      prev.compatibility = uniq([...prev.compatibility, ...p.compatibility]) as Compatibility[]
    }
  }
  return [...byId.values()]
}

let snapshot: Snapshot | null = null
let merged: CatalogPlugin[] = []
let inflight: Promise<RefreshResult> | null = null
let loadedFromDisk = false

async function loadDisk() {
  if (loadedFromDisk) return
  loadedFromDisk = true
  try {
    snapshot = JSON.parse(await readFile(CACHE_FILE, 'utf8')) as Snapshot
    merged = merge(snapshot)
  } catch {
    // no cache yet
  }
}

function statuses(): SourceStatus[] {
  return SOURCES.map((s) => snapshot?.sources[s.id]?.status ?? {
    id: s.id,
    label: s.label,
    repo: s.repo,
    official: s.official,
    entries: 0,
    skipped: 0,
  })
}

const fingerprint = (p: CatalogPlugin) => JSON.stringify({ ...p, listings: p.listings.map((l) => l.raw) })

async function doRefresh(): Promise<RefreshResult> {
  const prevSnap = snapshot
  const prevMerged = merged
  const now = new Date().toISOString()
  const memo = new Map<string, Promise<unknown>>()
  const next: Snapshot = { fetchedAt: now, sources: {} }

  await Promise.all(
    SOURCES.map(async (src) => {
      const prev = prevSnap?.sources[src.id]
      try {
        const { plugins, skipped } = await fetchSource(src, memo)
        next.sources[src.id] = {
          plugins,
          status: {
            id: src.id,
            label: src.label,
            repo: src.repo,
            official: src.official,
            entries: plugins.length,
            skipped,
            lastSuccessAt: now,
          },
        }
      } catch (err) {
        // Keep this source's last good entries.
        next.sources[src.id] = {
          plugins: prev?.plugins ?? [],
          status: {
            ...(prev?.status ?? {
              id: src.id,
              label: src.label,
              repo: src.repo,
              official: src.official,
              entries: 0,
              skipped: 0,
            }),
            lastError: err instanceof Error ? err.message : String(err),
            lastErrorAt: now,
          },
        }
      }
    }),
  )

  const anyOk = Object.values(next.sources).some((s) => s.status.lastSuccessAt === now)
  if (!anyOk && prevSnap) {
    // Every source failed: keep the old snapshot (incl. its fetchedAt), only record the errors.
    for (const id of Object.keys(next.sources)) prevSnap.sources[id] = { ...prevSnap.sources[id], status: next.sources[id].status }
    return { ok: false, added: 0, updated: 0, removed: 0, fetchedAt: prevSnap.fetchedAt, sources: statuses() }
  }
  if (!anyOk) throw new Error(Object.values(next.sources).map((s) => `${s.status.label}: ${s.status.lastError}`).join('; '))

  snapshot = next
  merged = merge(next)
  const before = new Map(prevMerged.map((p) => [p.id, fingerprint(p)]))
  let added = 0
  let updated = 0
  for (const p of merged) {
    const f = before.get(p.id)
    if (f == null) added++
    else if (f !== fingerprint(p)) updated++
  }
  const removed = prevMerged.filter((p) => !merged.some((m) => m.id === p.id)).length

  try {
    await mkdir(path.dirname(CACHE_FILE), { recursive: true })
    await writeFile(CACHE_FILE, JSON.stringify(snapshot))
  } catch (err) {
    console.warn('[catalog] could not persist cache', err)
  }
  const failed = Object.values(next.sources).some((s) => s.status.lastErrorAt === now)
  return { ok: !failed, added, updated, removed, fetchedAt: now, sources: statuses() }
}

export function refreshCatalog(): Promise<RefreshResult> {
  inflight ??= doRefresh().finally(() => {
    inflight = null
  })
  return inflight
}

export async function getCatalog() {
  await loadDisk()
  if (!snapshot) await refreshCatalog()
  else if (Date.now() - Date.parse(snapshot.fetchedAt) > TTL_MS) {
    // Stale-while-revalidate: serve the cached catalog, refresh in the background.
    refreshCatalog().catch((err) => console.warn('[catalog] background refresh failed', err))
  }
  return { plugins: merged, fetchedAt: snapshot!.fetchedAt, sources: statuses() }
}

const readmeCache = new Map<string, Promise<string | null>>()

export function getReadme(url: string) {
  if (!readmeCache.has(url)) {
    const p = fetchText(url).catch(() => null)
    readmeCache.set(url, p)
    void p.then((r) => r == null && readmeCache.delete(url))
  }
  return readmeCache.get(url)!
}
