import { keepPreviousData, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { AlertTriangle, Loader2, RefreshCw, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'

import { PluginCard, PluginCardSkeleton } from '#/components/plugins/plugin-card'
import { Button } from '#/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { listPlugins, refreshPluginCatalog } from '#/lib/catalog/functions'
import type { RefreshResult, SortKey, SourceStatus } from '#/lib/catalog/types'
import { cn } from '#/lib/utils'

const searchSchema = z.object({
  q: z.string().optional().catch(undefined),
  category: z.enum(['connectors', 'skills']).optional().catch(undefined),
  compat: z.enum(['claude', 'claude-code']).optional().catch(undefined),
  sort: z.enum(['name', 'popular', 'recent']).optional().catch(undefined),
  verified: z.boolean().optional().catch(undefined),
})
type DiscoverSearch = z.infer<typeof searchSchema>

export const Route = createFileRoute('/')({
  validateSearch: searchSchema,
  head: () => ({ meta: [{ title: 'All plugins · Plugin Directory' }] }),
  component: Discover,
})

const PAGE_SIZE = 24
const sortLabel: Record<SortKey, string> = { popular: 'Popular', name: 'Alphabetical', recent: 'Recently added' }

const pluginsQueryKey = (search: DiscoverSearch) => ['plugins', search] as const

function Discover() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const setSearch = (patch: Partial<DiscoverSearch>) =>
    navigate({ search: (s) => ({ ...s, ...patch }), replace: true, resetScroll: false })

  const query = useInfiniteQuery({
    queryKey: pluginsQueryKey(search),
    queryFn: ({ pageParam }) => listPlugins({ data: { ...search, offset: pageParam, limit: PAGE_SIZE } }),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextOffset ?? undefined,
    placeholderData: keepPreviousData,
  })
  const first = query.data?.pages[0]
  const items = query.data?.pages.flatMap((p) => p.items) ?? []
  const filtered = !!(search.q || search.category || search.compat || search.verified)

  return (
    <main className="mx-auto max-w-6xl px-4 pt-10 pb-16 sm:px-6">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">All plugins</h1>
      <p className="mt-2 max-w-2xl text-muted-foreground">
        Browse plugins that bundle skills, connectors, commands and agents, collected from public Claude marketplace
        catalogs.
      </p>

      <SearchBox value={search.q} onChange={(q) => setSearch({ q })} />

      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3">
        <Segmented
          label="Category"
          value={search.category}
          onChange={(category) => setSearch({ category })}
          options={[
            [undefined, 'All'],
            ['connectors', 'Connectors'],
            ['skills', 'Skills'],
          ]}
        />
        <Segmented
          label="Works with"
          showLabel
          value={search.compat}
          onChange={(compat) => setSearch({ compat })}
          options={[
            [undefined, 'Any'],
            ['claude', 'Claude'],
            ['claude-code', 'Claude Code'],
          ]}
        />
        {first?.verifiedAvailable && (
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              className="size-4 accent-sky-500"
              checked={!!search.verified}
              onChange={(e) => setSearch({ verified: e.target.checked || undefined })}
            />
            Verified only
          </label>
        )}
        <div className="ml-auto flex items-center gap-3">
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {first ? `${first.total} plugin${first.total === 1 ? '' : 's'}` : ' '}
          </span>
          {first && first.sortOptions.length > 1 && (
            <Select value={search.sort ?? first.sortOptions[0]} onValueChange={(v) => setSearch({ sort: v as SortKey })}>
              <SelectTrigger aria-label="Sort plugins" className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {first.sortOptions.map((s) => (
                  <SelectItem key={s} value={s}>
                    {sortLabel[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>

      {first && <SourceWarnings sources={first.sources} />}

      <section aria-label="Plugins" aria-busy={query.isFetching} className="mt-6">
        {query.isPending ? (
          <Grid>
            {Array.from({ length: 9 }, (_, i) => (
              <PluginCardSkeleton key={i} />
            ))}
          </Grid>
        ) : query.isError && !query.data ? (
          <ErrorState message={query.error.message} onRetry={() => query.refetch()} />
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border py-16 text-center">
            <p className="font-medium">No plugins match your search</p>
            <p className="mt-1 text-sm text-muted-foreground">Try a different term or remove some filters.</p>
            {filtered && (
              <Button variant="outline" className="mt-4" onClick={() => navigate({ search: {}, replace: true })}>
                Clear filters
              </Button>
            )}
          </div>
        ) : (
          <>
            <Grid className={cn(query.isPlaceholderData && 'opacity-60 transition-opacity')}>
              {items.map((p) => (
                <PluginCard key={p.id} plugin={p} />
              ))}
            </Grid>
            <div className="mt-8 flex flex-col items-center gap-2">
              {query.isFetchNextPageError && (
                <p role="alert" className="text-sm text-destructive-foreground">
                  Couldn't load more plugins.
                </p>
              )}
              {query.hasNextPage && (
                <Button variant="outline" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>
                  {query.isFetchingNextPage && <Loader2 className="animate-spin" />}
                  {query.isFetchNextPageError ? 'Retry' : 'View more'}
                </Button>
              )}
            </div>
          </>
        )}
      </section>

      {first && <CatalogFooter fetchedAt={first.fetchedAt} sources={first.sources} />}
    </main>
  )
}

function SearchBox({ value, onChange }: { value?: string; onChange: (q: string | undefined) => void }) {
  const [text, setText] = useState(value ?? '')
  const pushed = useRef(value)
  // Follow external changes (back/forward, "Clear filters") without clobbering what the user is typing.
  useEffect(() => {
    if (value !== pushed.current) {
      pushed.current = value
      setText(value ?? '')
    }
  }, [value])
  useEffect(() => {
    const t = setTimeout(() => {
      const q = text.trim() || undefined
      if (q !== pushed.current) {
        pushed.current = q
        onChange(q)
      }
    }, 250)
    return () => clearTimeout(t)
  }, [text])

  return (
    <div role="search" className="relative mt-8">
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        aria-label="Search plugins"
        placeholder="Search plugins"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && setText('')}
        className="h-12 w-full rounded-xl border border-input bg-muted/30 pr-12 pl-12 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 [&::-webkit-search-cancel-button]:hidden"
      />
      {text && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => setText('')}
          className="absolute top-1/2 right-3 grid size-8 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  )
}

function Segmented<T extends string>({
  label,
  showLabel,
  value,
  options,
  onChange,
}: {
  label: string
  showLabel?: boolean
  value: T | undefined
  options: [T | undefined, string][]
  onChange: (v: T | undefined) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2">
      {showLabel && <span className="text-sm text-muted-foreground">{label}</span>}
      <div className="flex rounded-lg border border-border p-0.5">
        {options.map(([v, text]) => (
          <button
            key={text}
            type="button"
            aria-pressed={value === v}
            onClick={() => onChange(v)}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring',
              value === v ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}

function Grid({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('grid gap-4 sm:grid-cols-2 lg:grid-cols-3', className)}>{children}</div>
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-destructive/50 py-14 text-center">
      <AlertTriangle aria-hidden className="mx-auto size-6 text-destructive-foreground" />
      <p className="mt-3 font-medium">Couldn't load the plugin catalog</p>
      <p className="mx-auto mt-1 max-w-lg text-sm break-words text-muted-foreground">{message}</p>
      <Button variant="outline" className="mt-4" onClick={onRetry}>
        Retry
      </Button>
    </div>
  )
}

const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString() : 'never')

function SourceWarnings({ sources }: { sources: SourceStatus[] }) {
  const failing = sources.filter((s) => s.lastErrorAt && (!s.lastSuccessAt || s.lastErrorAt > s.lastSuccessAt))
  if (!failing.length) return null
  return (
    <div role="status" className="mt-5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
      {failing.map((s) => (
        <p key={s.id}>
          Couldn't reach <strong>{s.label}</strong> on the last refresh.{' '}
          {s.lastSuccessAt ? `Showing its entries from ${fmt(s.lastSuccessAt)}.` : 'Its entries are unavailable.'}
        </p>
      ))}
    </div>
  )
}

function CatalogFooter({ fetchedAt, sources }: { fetchedAt: string; sources: SourceStatus[] }) {
  const qc = useQueryClient()
  const [result, setResult] = useState<RefreshResult | null>(null)
  const refresh = useMutation({
    mutationFn: () => refreshPluginCatalog(),
    onSuccess: async (r) => {
      setResult(r)
      await qc.invalidateQueries()
    },
  })

  return (
    <footer className="mt-16 border-t border-border pt-6 text-sm text-muted-foreground">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p>Catalog updated {fmt(fetchedAt)}</p>
        <Button variant="outline" size="sm" onClick={() => refresh.mutate()} disabled={refresh.isPending}>
          <RefreshCw className={cn(refresh.isPending && 'animate-spin')} />
          Refresh catalog
        </Button>
      </div>
      <p aria-live="polite" className="mt-2 min-h-5">
        {refresh.isError
          ? `Refresh failed: ${refresh.error.message}. The previous catalog is still shown.`
          : result
            ? result.ok
              ? `Refreshed: ${result.added} new, ${result.updated} updated, ${result.removed} removed.`
              : `Some sources failed to refresh; their last good entries are kept. ${result.added} new, ${result.updated} updated.`
            : null}
      </p>
      <ul className="mt-4 space-y-1">
        {sources.map((s) => (
          <li key={s.id}>
            <a href={`https://github.com/${s.repo}`} target="_blank" rel="noreferrer" className="underline-offset-2 hover:text-foreground hover:underline">
              {s.label}
            </a>{' '}
            ({s.repo}){s.official && ' · Anthropic-maintained'} · {s.entries} entries
            {s.skipped > 0 && ` · ${s.skipped} invalid entries skipped`}
          </li>
        ))}
      </ul>
    </footer>
  )
}
