import { queryOptions, useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { Link, createFileRoute, useCanGoBack, useRouter } from '@tanstack/react-router'
import type { ErrorComponentProps } from '@tanstack/react-router'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { Streamdown } from 'streamdown'

import { Chip, PluginIcon, VerifiedMark, capabilityLabel, compatLabel, typeLabel } from '#/components/plugins/plugin-card'
import { Button } from '#/components/ui/button'
import { getPlugin, getPluginReadme } from '#/lib/catalog/functions'

const pluginQuery = (id: string) =>
  queryOptions({ queryKey: ['plugin', id], queryFn: () => getPlugin({ data: { id } }) })

export const Route = createFileRoute('/plugins/$id')({
  loader: async ({ context, params }) => {
    const plugin = await context.queryClient.ensureQueryData(pluginQuery(params.id))
    return { name: plugin.name }
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.name ?? 'Plugin'} · Plugin Directory` }] }),
  component: PluginDetail,
  pendingComponent: DetailSkeleton,
  notFoundComponent: () => (
    <Shell>
      <h1 className="text-2xl font-semibold">Plugin not found</h1>
      <p className="mt-2 text-muted-foreground">It may have been removed from its marketplace.</p>
    </Shell>
  ),
  errorComponent: ({ error, reset }: ErrorComponentProps) => {
    const router = useRouter()
    return (
      <Shell>
        <div role="alert">
          <h1 className="text-2xl font-semibold">Couldn't load this plugin</h1>
          <p className="mt-2 break-words text-muted-foreground">{error instanceof Error ? error.message : String(error)}</p>
          <Button
            variant="outline"
            className="mt-4"
            onClick={() => {
              reset()
              void router.invalidate()
            }}
          >
            Retry
          </Button>
        </div>
      </Shell>
    )
  },
})

function BackLink() {
  const canGoBack = useCanGoBack()
  const router = useRouter()
  const cls = 'inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground'
  // History back keeps the listing's search, filters and loaded pages.
  return canGoBack ? (
    <button type="button" className={cls} onClick={() => router.history.back()}>
      <ArrowLeft className="size-4" /> All plugins
    </button>
  ) : (
    <Link to="/" className={cls}>
      <ArrowLeft className="size-4" /> All plugins
    </Link>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-6xl px-4 pt-8 pb-16 sm:px-6">
      <BackLink />
      <div className="mt-6">{children}</div>
    </main>
  )
}

function PluginDetail() {
  const { id } = Route.useParams()
  const { data: p } = useSuspenseQuery(pluginQuery(id))
  const readme = useQuery({ queryKey: ['readme', id], queryFn: () => getPluginReadme({ data: { id } }), staleTime: Infinity })

  const lists: [string, string[] | undefined, (s: string) => string][] = [
    ['Skills', p.skills, (s) => s],
    ['Commands', p.commands, (s) => `/${s}`],
    ['Agents', p.agents, (s) => s],
    ['MCP servers', p.mcpServers, (s) => s],
    ['LSP servers', p.lspServers, (s) => s],
    ['Tools', p.tools, (s) => s],
  ]
  const shown = lists.filter(([, xs]) => xs?.length)

  return (
    <Shell>
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <PluginIcon id={p.id} name={p.name} iconUrl={p.iconUrl} size="lg" />
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight">
            <span className="break-words">{p.name}</span>
            {p.verified && <VerifiedMark />}
          </h1>
          <p className="mt-1 text-muted-foreground">
            {p.publisher ?? 'Unknown publisher'}
            {p.listings.some((l) => l.official) && ' · Listed in an Anthropic-maintained catalog'}
          </p>
          <p className="mt-3 max-w-3xl leading-relaxed">{p.description || <em className="text-muted-foreground">No description provided.</em>}</p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            <Chip className="text-foreground/80">{typeLabel[p.type]}</Chip>
            {p.capabilities.map((c) => (
              <Chip key={c}>{capabilityLabel[c]}</Chip>
            ))}
          </div>
        </div>
      </header>

      <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_280px]">
        <div className="min-w-0 space-y-10">
          <section aria-labelledby="components">
            <h2 id="components" className="text-lg font-semibold">
              What's included
            </h2>
            {!p.componentsIndexed && (
              <p className="mt-2 text-sm text-muted-foreground">
                This plugin's code lives in an external repository, so only components declared in its manifest are
                listed here. See the source for the full contents.
              </p>
            )}
            {shown.length ? (
              <dl className="mt-4 space-y-5">
                {shown.map(([label, xs, show]) => (
                  <div key={label}>
                    <dt className="text-sm font-medium text-muted-foreground">
                      {label} ({xs!.length})
                    </dt>
                    <dd className="mt-2 flex flex-wrap gap-1.5">
                      {xs!.map((x) => (
                        <code key={x} className="rounded-md bg-muted px-2 py-1 font-mono text-xs">
                          {show(x)}
                        </code>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">No components were found in the catalog data.</p>
            )}
          </section>

          <section aria-labelledby="readme">
            <h2 id="readme" className="text-lg font-semibold">
              Overview
            </h2>
            {readme.isPending ? (
              <div aria-hidden className="mt-4 space-y-2">
                <div className="h-3 w-full animate-pulse rounded bg-muted" />
                <div className="h-3 w-4/5 animate-pulse rounded bg-muted" />
              </div>
            ) : readme.data ? (
              <div className="prose prose-sm prose-invert mt-4 max-w-none">
                <Streamdown>{readme.data}</Streamdown>
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">
                {readme.isError ? "Couldn't load the README." : 'No README is available for this plugin.'}
              </p>
            )}
          </section>

          <details className="rounded-lg border border-border p-4 text-sm">
            <summary className="cursor-pointer font-medium">Original manifest entries</summary>
            {p.listings.map((l) => (
              <div key={l.id} className="mt-4">
                <p className="text-muted-foreground">
                  {l.label} ({l.repo})
                </p>
                <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">{JSON.stringify(l.raw, null, 2)}</pre>
              </div>
            ))}
          </details>
        </div>

        <aside aria-label="Plugin details">
          <dl className="space-y-4 text-sm">
            <Meta label="Works with">{p.compatibility.map((c) => compatLabel[c]).join(', ')}</Meta>
            <Meta label="Version">{p.version}</Meta>
            <Meta label="Author">
              {p.author && (
                <>
                  {p.author.url ? <Ext href={p.author.url}>{p.author.name}</Ext> : p.author.name}
                  {p.author.email && <div className="text-muted-foreground">{p.author.email}</div>}
                </>
              )}
            </Meta>
            <Meta label="License">{p.license}</Meta>
            <Meta label="Categories">{p.categories.length ? p.categories.join(', ') : undefined}</Meta>
            <Meta label="Installs">{p.usageCount?.toLocaleString()}</Meta>
            <Meta label="Published">{p.publishedAt && new Date(p.publishedAt).toLocaleDateString()}</Meta>
            <Meta label="Updated">{p.updatedAt && new Date(p.updatedAt).toLocaleDateString()}</Meta>
            <Meta label="Listed in">
              <ul className="space-y-1">
                {p.listings.map((l) => (
                  <li key={l.id}>
                    <Ext href={`https://github.com/${l.repo}`}>{l.label}</Ext>
                    {l.official && <span className="text-muted-foreground"> · Anthropic-maintained</span>}
                  </li>
                ))}
              </ul>
            </Meta>
            <Meta label="Links">
              <ul className="space-y-1">
                {p.marketplaceSource.sourceUrl && (
                  <li>
                    <Ext href={p.marketplaceSource.sourceUrl}>View source</Ext>
                  </li>
                )}
                {p.homepage && p.homepage !== p.marketplaceSource.sourceUrl && (
                  <li>
                    <Ext href={p.homepage}>Homepage / docs</Ext>
                  </li>
                )}
              </ul>
            </Meta>
          </dl>
        </aside>
      </div>
    </Shell>
  )
}

/** Renders nothing when the value is missing, so absent metadata is simply not shown. */
function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  if (children == null || children === '' || children === false) return null
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words">{children}</dd>
    </div>
  )
}

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  if (!/^https?:\/\//.test(href)) return <>{children}</>
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-foreground underline-offset-2 hover:underline">
      {children}
      <ExternalLink aria-hidden className="size-3" />
    </a>
  )
}

function DetailSkeleton() {
  return (
    <Shell>
      <div aria-hidden className="flex gap-4">
        <div className="size-14 animate-pulse rounded-xl bg-muted" />
        <div className="flex-1 space-y-3">
          <div className="h-7 w-1/3 animate-pulse rounded bg-muted" />
          <div className="h-4 w-1/4 animate-pulse rounded bg-muted" />
          <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
        </div>
      </div>
    </Shell>
  )
}
