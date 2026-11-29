import { describe, it, expect } from 'vitest'
import { execFileSync, execFile } from 'node:child_process'
import http from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanProject, projectPage, buildConfig, sitemap, countsSentence, rankTrendingWeek } from './prerender.mjs'
import { rankByTrending } from '../src/lib/trending.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TEMPLATE = readFileSync(path.join(ROOT, 'index.html'), 'utf8')
const BASE = JSON.parse(readFileSync(path.join(ROOT, 'staticwebapp.config.base.json'), 'utf8'))

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const raw = (n, extra = {}) => ({
  id: id(n),
  name: `Project ${n}`,
  tagline: `Tagline ${n}`,
  description: `Description ${n}`,
  website_url: 'https://example.com/p',
  github_url: 'javascript:alert(1)',
  status: 'active',
  upvotes_count: n,
  created_at: `2026-10-${String((n % 28) + 1).padStart(2, '0')}T12:00:00Z`,
  updated_at: '2026-11-01T12:00:00Z',
  categories: { id: 'c', name: 'Emerging Technology' },
  users: { id: 'u', username: 'SECRET_USERNAME', full_name: 'SECRET_FULL_NAME', avatar_url: 'https://x/a.png' },
  ...extra,
})

describe('cleanProject', () => {
  it('drops every user field', () => {
    const p = cleanProject(raw(1))
    expect(JSON.stringify(p)).not.toMatch(/SECRET_|avatar/)
  })
  it('rejects ids that are not UUIDs, so an id cannot become a file path', () => {
    expect(cleanProject(raw(1, { id: '../../index' }))).toBeNull()
  })
  it('rejects non-active projects and non-http links', () => {
    expect(cleanProject(raw(1, { status: 'hidden' }))).toBeNull()
    expect(cleanProject(raw(1)).github).toBeNull()
  })
})

describe('projectPage', () => {
  it('has its own canonical, title and H1, and escapes project text', () => {
    const p = cleanProject(raw(2, { name: 'Evil </script><script>alert(1)</script>' }))
    const html = projectPage(TEMPLATE, p)
    expect(html).toContain(`<link rel="canonical" href="https://illinihunt.org/project/${id(2)}" />`)
    expect(html).not.toContain('href="https://illinihunt.org/" />')
    expect(html).toMatch(/<h1[^>]*>Evil &lt;\/script&gt;/)
    expect(html).not.toContain('<script>alert(1)')
    expect(html).toContain('"datePublished"')
    expect(html).toContain('/src/main.tsx') // still boots the SPA
  })
})

describe('literal insertion', () => {
  it('keeps $ sequences in project text unchanged', () => {
    const p = cleanProject(raw(5, { name: 'Budget $$ $& $1', tagline: "$' and $`" }))
    const html = projectPage(TEMPLATE, p)
    expect(html).toContain('<title>Budget $$ $&amp; $1 — IlliniHunt</title>')
    expect(html).toContain('<h1 style="color:#fff;font-size:1.85rem;line-height:1.2;margin:0 0 .75rem">Budget $$ $&amp; $1</h1>')
    expect(html).toContain('$&#39; and $`')
  })
})

describe('buildConfig', () => {
  it('routes each project before the /project/* catch-all and points /trending at its page', () => {
    const projects = [1, 2, 3].map((n) => cleanProject(raw(n)))
    const cfg = JSON.parse(buildConfig(BASE, projects).json)
    const routes = cfg.routes.map((r) => r.route)
    expect(routes.indexOf(`/project/${id(1)}`)).toBeLessThan(routes.indexOf('/project/*'))
    expect(cfg.routes.find((r) => r.route === '/trending').rewrite).toBe('/trending.html')
    expect(cfg.responseOverrides).toEqual(BASE.responseOverrides)
    // MSAL silent renewal frames the site root from the same origin; other sites stay blocked.
    expect(cfg.globalHeaders['Content-Security-Policy']).toContain("frame-ancestors 'self'")
  })
  it('stays under the 20 KB SWA limit by keeping the newest projects', () => {
    const projects = Array.from({ length: 600 }, (_, n) => cleanProject(raw(n + 1)))
    const { json, routed } = buildConfig(BASE, projects)
    expect(Buffer.byteLength(json)).toBeLessThanOrEqual(19_500)
    expect(routed.length).toBeGreaterThan(100)
    expect(routed[0].id).toBe(projects[0].id)
  })
  it('fills the budget in one pass for a very large catalog', () => {
    const projects = Array.from({ length: 10_000 }, (_, n) => cleanProject(raw(n + 1)))
    const t = Date.now()
    const { json, routed } = buildConfig(BASE, projects)
    expect(Date.now() - t).toBeLessThan(1000)
    expect(Buffer.byteLength(json)).toBeLessThanOrEqual(19_500)
    // Nearly full: one more route would not fit.
    expect(19_500 - Buffer.byteLength(json)).toBeLessThan(Buffer.byteLength(JSON.stringify({ route: `/project/${id(1)}`, rewrite: `/project/${id(1)}.html` })) + 1)
    expect(routed.map((p) => p.id)).toEqual(projects.slice(0, routed.length).map((p) => p.id))
  })
})

describe('trending parity with the live page', () => {
  it('ranks exactly like rankByTrending(projects, "week")', () => {
    const now = Date.now()
    const ago = (h) => new Date(now - h * 3_600_000).toISOString()
    const rows = [
      raw(11, { upvotes_count: 3, comments_count: 0, created_at: ago(5) }),
      raw(12, { upvotes_count: 1, comments_count: 4, created_at: ago(30) }),
      raw(13, { upvotes_count: 20, comments_count: 1, created_at: ago(150) }),
      raw(14, { upvotes_count: 50, comments_count: 9, created_at: ago(24 * 9) }), // outside the week
      raw(15, { upvotes_count: 0, comments_count: 0, created_at: ago(1) }),
      // Order of 16 vs 17 flips if the exponent is 1.5 instead of 1.8.
      raw(16, { upvotes_count: 1, comments_count: 0, created_at: ago(0.001) }),
      raw(17, { upvotes_count: 500, comments_count: 0, created_at: ago(98) }),
    ]
    const live = rankByTrending(rows.map((r) => ({ ...r })), 'week').map((r) => r.id)
    const ours = rankTrendingWeek(rows.map(cleanProject), new Date(now)).map((p) => p.id)
    expect(ours).toEqual(live)
    expect(ours).not.toContain(id(14))
  })
})

describe('sitemap and counts', () => {
  it('lists every active project even past the config route limit', () => {
    const projects = Array.from({ length: 600 }, (_, n) => cleanProject(raw(n + 1)))
    const { routed } = buildConfig(BASE, projects)
    expect(routed.length).toBeLessThan(projects.length)
    expect((sitemap(projects).match(/\/project\//g) || []).length).toBe(600)
  })
  it('lists projects with lastmod and drops /submit', () => {
    const xml = sitemap([cleanProject(raw(4))])
    expect(xml).toContain('<loc>https://illinihunt.org/</loc>\n    <changefreq>') // listing pages: no lastmod
    expect(xml).toContain('<loc>https://illinihunt.org/trending</loc>\n    <changefreq>')
    expect(xml).toContain(`<loc>https://illinihunt.org/project/${id(4)}</loc>\n    <lastmod>2026-11-01</lastmod>`)
    expect(xml).not.toContain('/submit')
  })
  it('dates the counts and refuses to invent them', () => {
    expect(countsSentence({ projects: 34, users: 75 }, new Date('2026-11-29T00:00:00Z'))).toMatch(/^As of November 2026, .*34 active projects.*75 registered members/)
    expect(countsSentence(null, new Date())).toBeNull()
  })
})

describe('prerender end to end (fixture, no network)', () => {
  it('writes every artifact and leaks no user field', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'prerender-'))
    copyFileSync(path.join(ROOT, 'index.html'), path.join(dir, 'index.html'))
    copyFileSync(path.join(ROOT, 'public', 'llms.txt'), path.join(dir, 'llms.txt'))
    const fixture = path.join(dir, 'fixture.json')
    writeFileSync(fixture, JSON.stringify({
      projects: [raw(1), raw(2), raw(3, { status: 'hidden' })],
      stats: { projects: 2, users: 9, votes: 3, comments: 0 },
      trendingPool: [raw(2)], // posted in October: outside this week
    }))
    execFileSync('node', [path.join(ROOT, 'scripts', 'prerender.mjs')], {
      env: { ...process.env, PRERENDER_DIST: dir, PRERENDER_FIXTURE: fixture, PRERENDER_NOW: '2026-11-29T12:00:00Z' },
    })
    expect(readdirSync(path.join(dir, 'project')).sort()).toEqual([`${id(1)}.html`, `${id(2)}.html`])
    const all = ['index.html', 'trending.html', 'sitemap.xml', 'llms.txt', 'staticwebapp.config.json', `project/${id(1)}.html`]
      .map((f) => readFileSync(path.join(dir, f), 'utf8')).join('\n')
    expect(all).not.toMatch(/SECRET_/)
    expect(readFileSync(path.join(dir, 'llms.txt'), 'utf8')).toContain('As of November 2026, the catalog holds 2 active projects')
    expect(readFileSync(path.join(dir, 'trending.html'), 'utf8')).toContain('<link rel="canonical" href="https://illinihunt.org/trending" />')
    expect(readFileSync(path.join(dir, 'index.html'), 'utf8')).toContain(`href="/project/${id(1)}"`)
    expect(existsSync(path.join(dir, 'project', `${id(3)}.html`))).toBe(false)
    expect(readFileSync(path.join(dir, 'trending.html'), 'utf8')).toContain("No projects qualified for this week's ranking.")
  })

  it('still succeeds with static-only output when the API is down', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'prerender-'))
    copyFileSync(path.join(ROOT, 'index.html'), path.join(dir, 'index.html'))
    copyFileSync(path.join(ROOT, 'public', 'llms.txt'), path.join(dir, 'llms.txt'))
    execFileSync('node', [path.join(ROOT, 'scripts', 'prerender.mjs')], {
      env: { ...process.env, PRERENDER_DIST: dir, PRERENDER_API: 'http://127.0.0.1:9/api' },
      stdio: 'pipe',
    })
    const llms = readFileSync(path.join(dir, 'llms.txt'), 'utf8')
    expect(llms).not.toContain('{{CATALOG_COUNTS}}')
    expect(llms).not.toMatch(/\d+ active projects/)
    const trending = readFileSync(path.join(dir, 'trending.html'), 'utf8')
    expect(trending).toContain('could not be loaded')
    expect(trending).not.toContain('qualified')
    expect(JSON.parse(readFileSync(path.join(dir, 'staticwebapp.config.json'), 'utf8')).routes.length).toBe(BASE.routes.length)
  })

  it('keeps project pages when only stats fails, and reads VITE_API_URL', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'prerender-'))
    copyFileSync(path.join(ROOT, 'index.html'), path.join(dir, 'index.html'))
    copyFileSync(path.join(ROOT, 'public', 'llms.txt'), path.join(dir, 'llms.txt'))
    const server = http.createServer((req, res) => {
      if (req.url.startsWith('/api/projects')) {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ projects: [raw(7)], total: 1 }))
      } else {
        res.statusCode = 500
        res.end('{}')
      }
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    const { port } = server.address()
    try {
      await new Promise((resolve, reject) => execFile('node', [path.join(ROOT, 'scripts', 'prerender.mjs')], {
        env: { ...process.env, PRERENDER_DIST: dir, PRERENDER_API: '', VITE_API_URL: `http://127.0.0.1:${port}/api` },
      }, (err) => (err ? reject(err) : resolve())))
    } finally {
      server.close()
    }
    expect(existsSync(path.join(dir, 'project', `${id(7)}.html`))).toBe(true)
    expect(readFileSync(path.join(dir, 'sitemap.xml'), 'utf8')).toContain(`/project/${id(7)}`)
    expect(readFileSync(path.join(dir, 'llms.txt'), 'utf8')).not.toMatch(/\d+ active projects/)
  })

  it('reads VITE_API_URL from .env.local like vite build does', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'prerender-'))
    const envDir = mkdtempSync(path.join(tmpdir(), 'prerender-env-'))
    copyFileSync(path.join(ROOT, 'index.html'), path.join(dir, 'index.html'))
    copyFileSync(path.join(ROOT, 'public', 'llms.txt'), path.join(dir, 'llms.txt'))
    const server = http.createServer((req, res) => {
      res.setHeader('content-type', 'application/json')
      if (req.url.startsWith('/api/stats')) return res.end(JSON.stringify({ projects: 1, users: 3 }))
      res.end(JSON.stringify({ projects: [raw(8)], total: 1 }))
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    const { port } = server.address()
    writeFileSync(path.join(envDir, '.env.local'), `VITE_API_URL=http://127.0.0.1:${port}/api\n`)
    const env = { ...process.env, PRERENDER_DIST: dir, PRERENDER_ENV_DIR: envDir }
    delete env.PRERENDER_API
    delete env.VITE_API_URL
    try {
      await new Promise((resolve, reject) => execFile('node', [path.join(ROOT, 'scripts', 'prerender.mjs')], { env },
        (err) => (err ? reject(err) : resolve())))
    } finally {
      server.close()
    }
    expect(existsSync(path.join(dir, 'project', `${id(8)}.html`))).toBe(true)
    expect(readFileSync(path.join(dir, 'llms.txt'), 'utf8')).toContain('holds 1 active projects')
  })
})
