// Run: npx tsx --test src/lib/catalog/catalog.test.ts
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

process.env.CATALOG_CACHE_FILE = path.join(tmpdir(), `catalog-test-${process.pid}.json`)

const { getCatalog, refreshCatalog } = await import('./catalog.server')
const { queryCatalog } = await import('./query')

const official = {
  name: 'claude-plugins-official',
  plugins: [
    { name: 'alpha', description: 'Local skill plugin', author: { name: 'Anthropic' }, source: './plugins/alpha', category: 'development' },
    { name: 'gamma', description: 'External MCP', source: { source: 'url', url: 'https://github.com/acme/gamma.git', sha: 'abc' } },
    { name: 'shared', description: 'In both', source: './plugins/shared' },
    { description: 'invalid: no name', source: './x' },
  ],
}
const kw = { name: 'knowledge-work-plugins', plugins: [{ name: 'shared', description: 'KW copy', source: './shared' }, { name: 'beta', source: './beta' }] }
const tree = {
  tree: ['plugins/alpha/skills/design/SKILL.md', 'plugins/alpha/commands/go.md', 'plugins/alpha/README.md', 'plugins/shared/.mcp.json'].map((p) => ({ path: p })),
}

let failKw = false
let failAll = false
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input)
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })
  if (failAll || (failKw && url.includes('knowledge-work'))) return new Response('boom', { status: 503 })
  if (url.endsWith('claude-plugins-official/main/.claude-plugin/marketplace.json')) return json(official)
  if (url.endsWith('knowledge-work-plugins/main/.claude-plugin/marketplace.json')) return json(kw)
  if (url.includes('claude-plugins-official/git/trees')) return json(tree)
  if (url.endsWith('plugins/shared/.mcp.json')) return json({ mcpServers: { linear: {} } })
  if (url === 'https://raw.githubusercontent.com/acme/gamma/abc/.claude-plugin/plugin.json') return json({ version: '2.0.0', keywords: ['crm'] })
  if (url === 'https://raw.githubusercontent.com/acme/gamma/abc/.mcp.json') return json({ gamma: { command: 'x' } })
  return new Response('nf', { status: 404 })
}) as typeof fetch

test('normalizes, merges and queries real-shaped manifests', async () => {
  const { plugins, sources } = await getCatalog()
  const by = Object.fromEntries(plugins.map((p) => [p.id, p]))
  assert.deepEqual(Object.keys(by).sort(), ['alpha', 'beta', 'gamma', 'shared'])
  assert.equal(sources[0].skipped, 1)

  assert.deepEqual(by.alpha.skills, ['design'])
  assert.deepEqual(by.alpha.commands, ['go'])
  assert.equal(by.alpha.type, 'skill')
  assert.equal(by.alpha.componentsIndexed, true)
  assert.match(by.alpha.readmeUrl!, /plugins\/alpha\/README\.md$/)

  assert.equal(by.gamma.type, 'connector')
  assert.equal(by.gamma.version, '2.0.0')
  assert.equal(by.gamma.publisher, 'acme')
  assert.equal(by.gamma.componentsIndexed, false)
  assert.deepEqual(by.gamma.categories, ['crm'])

  // Earlier source wins; later source adds a listing and compatibility.
  assert.equal(by.shared.description, 'In both')
  assert.deepEqual(by.shared.compatibility, ['claude-code', 'claude'])
  assert.equal(by.shared.listings.length, 2)
  assert.deepEqual(by.shared.mcpServers, ['linear'])

  // Missing metadata stays missing.
  assert.equal(by.beta.description, '')
  assert.equal(by.beta.publisher, undefined)
  assert.equal(by.beta.verified, undefined)

  assert.deepEqual(queryCatalog(plugins, { category: 'connectors' }).items.map((p) => p.id), ['gamma', 'shared'])
  assert.deepEqual(queryCatalog(plugins, { compat: 'claude' }).items.map((p) => p.id), ['beta', 'shared'])
  assert.deepEqual(queryCatalog(plugins, { q: 'DESIGN' }).items.map((p) => p.id), ['alpha'])
  const page = queryCatalog(plugins, { limit: 3 })
  assert.equal(page.total, 4)
  assert.equal(page.nextOffset, 3)
  assert.deepEqual(queryCatalog(plugins, { offset: 3, limit: 3 }).items.map((p) => p.id), ['shared'])
  // Unsupported sort falls back to alphabetical rather than inventing order.
  assert.deepEqual(queryCatalog(plugins, { sort: 'popular' }).items.map((p) => p.id), ['alpha', 'beta', 'gamma', 'shared'])
})

test('a failing source keeps its last good entries', async () => {
  failKw = true
  const r = await refreshCatalog()
  assert.equal(r.ok, false)
  const kwStatus = r.sources.find((s) => s.id === 'knowledge-work-plugins')!
  assert.ok(kwStatus.lastError && kwStatus.lastSuccessAt)
  const { plugins } = await getCatalog()
  assert.ok(plugins.some((p) => p.id === 'beta'))
})

test('total failure keeps the previous snapshot', async () => {
  const before = (await getCatalog()).fetchedAt
  failAll = true
  const r = await refreshCatalog()
  assert.equal(r.ok, false)
  assert.equal(r.fetchedAt, before)
  assert.equal((await getCatalog()).plugins.length, 4)
  failAll = failKw = false
})

test('refresh reports updated and new entries', async () => {
  official.plugins[0].description = 'Changed'
  official.plugins.push({ name: 'delta', description: 'new', source: './plugins/delta' } as never)
  const r = await refreshCatalog()
  assert.equal(r.ok, true)
  assert.equal(r.added, 1)
  assert.ok(r.updated >= 1)
})
