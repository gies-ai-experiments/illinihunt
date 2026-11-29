import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanProject, projectPage, buildConfig, sitemap, countsSentence } from './prerender.mjs'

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

describe('buildConfig', () => {
  it('routes each project before the /project/* catch-all and points /trending at its page', () => {
    const projects = [1, 2, 3].map((n) => cleanProject(raw(n)))
    const cfg = JSON.parse(buildConfig(BASE, projects).json)
    const routes = cfg.routes.map((r) => r.route)
    expect(routes.indexOf(`/project/${id(1)}`)).toBeLessThan(routes.indexOf('/project/*'))
    expect(cfg.routes.find((r) => r.route === '/trending').rewrite).toBe('/trending.html')
    expect(cfg.responseOverrides).toEqual(BASE.responseOverrides)
  })
  it('stays under the 20 KB SWA limit by keeping the newest projects', () => {
    const projects = Array.from({ length: 600 }, (_, n) => cleanProject(raw(n + 1)))
    const { json, routed } = buildConfig(BASE, projects)
    expect(Buffer.byteLength(json)).toBeLessThanOrEqual(19_500)
    expect(routed.length).toBeGreaterThan(100)
    expect(routed[0].id).toBe(projects[0].id)
  })
})

describe('sitemap and counts', () => {
  it('lists projects with lastmod and drops /submit', () => {
    const xml = sitemap([cleanProject(raw(4))], new Date('2026-11-01T00:00:00Z'))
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
      trending: [raw(2)],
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
    expect(JSON.parse(readFileSync(path.join(dir, 'staticwebapp.config.json'), 'utf8')).routes.length).toBe(BASE.routes.length)
  })
})
