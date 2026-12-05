import { Link } from '@tanstack/react-router'
import { BadgeCheck } from 'lucide-react'
import { useState } from 'react'

import { cn } from '#/lib/utils'
import type { Capability, Compatibility, PluginSummary, PluginType } from '#/lib/catalog/types'

export const compatLabel: Record<Compatibility, string> = { claude: 'Claude', 'claude-code': 'Claude Code' }
export const typeLabel: Record<PluginType, string> = { connector: 'Connector', skill: 'Skill', plugin: 'Plugin' }
export const capabilityLabel: Record<Capability, string> = {
  mcp: 'MCP server',
  skills: 'Skills',
  commands: 'Commands',
  agents: 'Agents',
  hooks: 'Hooks',
  lsp: 'LSP',
}

const tints = ['bg-orange-500/20 text-orange-200', 'bg-sky-500/20 text-sky-200', 'bg-emerald-500/20 text-emerald-200', 'bg-violet-500/20 text-violet-200', 'bg-rose-500/20 text-rose-200', 'bg-amber-500/20 text-amber-200']

export function PluginIcon({ id, name, iconUrl, size = 'md' }: { id: string; name: string; iconUrl?: string; size?: 'md' | 'lg' }) {
  const [failed, setFailed] = useState(false)
  const box = size === 'lg' ? 'size-14 rounded-xl text-xl' : 'size-10 rounded-lg text-base'
  if (iconUrl && !failed) {
    return (
      <img
        src={iconUrl}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={cn(box, 'shrink-0 bg-muted object-cover')}
      />
    )
  }
  const tint = tints[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % tints.length]
  return (
    <span aria-hidden className={cn(box, tint, 'grid shrink-0 place-items-center font-semibold uppercase')}>
      {name.replace(/[^a-z0-9]/gi, '').charAt(0) || '?'}
    </span>
  )
}

export function VerifiedMark() {
  return <BadgeCheck aria-label="Verified publisher" className="size-4 shrink-0 text-sky-400" />
}

export function Chip({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground', className)}>
      {children}
    </span>
  )
}

export function PluginCard({ plugin }: { plugin: PluginSummary }) {
  return (
    <Link
      to="/plugins/$id"
      params={{ id: plugin.id }}
      className="group flex h-full flex-col gap-3 rounded-xl border border-border/70 bg-card p-5 transition-colors hover:border-foreground/25 hover:bg-muted/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <div className="flex items-start gap-3">
        <PluginIcon id={plugin.id} name={plugin.name} iconUrl={plugin.iconUrl} />
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 font-medium text-foreground">
            <span className="truncate">{plugin.name}</span>
            {plugin.verified && <VerifiedMark />}
          </h3>
          <p className="truncate text-sm text-muted-foreground">{plugin.publisher ?? 'Unknown publisher'}</p>
        </div>
      </div>
      <p className="line-clamp-3 flex-1 text-sm leading-relaxed text-muted-foreground">
        {plugin.description || <em>No description provided.</em>}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Chip className="text-foreground/80">{typeLabel[plugin.type]}</Chip>
        {plugin.compatibility.map((c) => (
          <Chip key={c}>{compatLabel[c]}</Chip>
        ))}
      </div>
    </Link>
  )
}

export function PluginCardSkeleton() {
  return (
    <div aria-hidden className="flex h-48 flex-col gap-3 rounded-xl border border-border/70 p-5">
      <div className="flex gap-3">
        <div className="size-10 animate-pulse rounded-lg bg-muted" />
        <div className="flex-1 space-y-2">
          <div className="h-4 w-1/2 animate-pulse rounded bg-muted" />
          <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
        </div>
      </div>
      <div className="h-3 w-full animate-pulse rounded bg-muted" />
      <div className="h-3 w-5/6 animate-pulse rounded bg-muted" />
    </div>
  )
}
