#!/usr/bin/env node
// Build-time prerender for crawlers and agents that do not run JavaScript.
//
// Runs after `vite build`. It reads public project data from the read API and writes:
//   dist/index.html              homepage fallback with dated counts and recent projects
//   dist/trending.html           trending list, its own title and canonical
//   dist/project/<id>.html       one page per active project, its own title and canonical
//   dist/sitemap.xml             static pages + every project URL with lastmod
//   dist/llms.txt                counts with an "as of" date
//   dist/staticwebapp.config.json
//       staticwebapp.config.base.json plus one exact route per prerendered project,
//       placed before the /project/* SPA catch-all. SWA evaluates routes in order and
//       stops at the first match. The file must stay under 20 KB (SWA limit).
//
// Every page keeps the built SPA bundle, so people with JavaScript get the normal app.
//
// Privacy: only project fields the public UI already shows are used (name, tagline,
// description, category, links, dates, vote count). No user fields (names, avatars,
// usernames, ids) are written, even though the list endpoint returns some of them.
//
// If the API is unreachable the build still succeeds: pages fall back to the plain
// shell and the sitemap lists only static pages. It never invents counts.
//
// Env:
//   PRERENDER_API      API base; else VITE_API_URL as Vite resolves it; else production
//   PRERENDER_ENV_DIR  directory Vite env files are read from (default repo root; tests)
//   PRERENDER_FIXTURE  path to a JSON file {projects, stats} used instead of
//                      the network (tests)
//   PRERENDER_DIST     output dir (default ./dist)
//   PRERENDER_NOW      ISO date to use as "today" (tests)

import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.resolve(process.env.PRERENDER_DIST || path.join(ROOT, 'dist'))
const DEFAULT_API = 'https://illinihunt.azurewebsites.net/api'

// Same API the app is built against, so the HTML and the app agree. Vite's loadEnv reads
// .env, .env.local, .env.production(.local) and exported VITE_* vars, exactly as
// `vite build` does. PRERENDER_API overrides it; PRERENDER_ENV_DIR is for tests.
export async function resolveApi() {
  let viteUrl = process.env.VITE_API_URL
  try {
    const { loadEnv } = await import('vite')
    viteUrl = loadEnv('production', process.env.PRERENDER_ENV_DIR || ROOT, 'VITE_').VITE_API_URL || viteUrl
  } catch (err) {
    console.warn(`prerender: could not load the Vite env (${err.message}); using the shell env`)
  }
  return (process.env.PRERENDER_API || viteUrl || DEFAULT_API).replace(/\/$/, '')
}
const SITE = 'https://illinihunt.org'
const CONFIG_LIMIT = 19_500 // bytes; SWA rejects a config over 20 KB
const NOW = process.env.PRERENDER_NOW ? new Date(process.env.PRERENDER_NOW) : new Date()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const A = 'color:#FF8C5A'
const H2 = 'color:#fff;font-size:1.15rem;margin:2rem 0 .5rem'
const H1 = 'color:#fff;font-size:1.85rem;line-height:1.2;margin:0 0 .75rem'
const MUTED = 'color:#94A3B8'
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December']

export const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export const monthYear = (d) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
export const longDate = (d) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`
const isoDay = (d) => d.toISOString().slice(0, 10)

export function safeUrl(u) {
  if (typeof u !== 'string') return null
  try {
    const url = new URL(u)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

const toDate = (v) => {
  const d = v ? new Date(v) : null
  return d && !Number.isNaN(d.getTime()) ? d : null
}

// Keep only public, UI-visible project fields. Drops every user field.
export function cleanProject(p) {
  if (!p || typeof p.id !== 'string' || !UUID.test(p.id)) return null
  if (p.status && p.status !== 'active') return null
  const name = String(p.name ?? '').trim()
  if (!name) return null
  return {
    id: p.id.toLowerCase(),
    name,
    tagline: String(p.tagline ?? '').trim(),
    description: String(p.description ?? '').trim(),
    category: p.categories?.name ? String(p.categories.name) : null,
    website: safeUrl(p.website_url),
    github: safeUrl(p.github_url),
    image: safeUrl(p.image_url),
    votes: Number.isFinite(p.upvotes_count) ? p.upvotes_count : 0,
    comments: Number.isFinite(p.comments_count) ? p.comments_count : 0,
    created: toDate(p.created_at),
    updated: toDate(p.updated_at) || toDate(p.created_at),
  }
}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { accept: 'application/json' } })
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`)
  return res.json()
}

async function loadData(API) {
  if (process.env.PRERENDER_FIXTURE) {
    return JSON.parse(await readFile(process.env.PRERENDER_FIXTURE, 'utf8'))
  }
  // Read until the API's total is reached or a page comes back empty. No fixed cap: the
  // sitemap must list every active project.
  const projects = []
  for (let offset = 0; ; offset += 100) {
    const page = await getJson(`${API}/projects?limit=100&offset=${offset}&sort=recent`)
    projects.push(...(page.projects || []))
    if (!page.projects?.length || projects.length >= (page.total ?? 0)) break
  }
  // Counts and the trending pool are optional: a failure drops only that part.
  // The pool is the one the live TrendingPage ranks: StatsService.getTrendingProjects(
  // MIN_TRENDING_POOL_SIZE) -> /projects?sort=popular&limit=50.
  const [stats, pool] = await Promise.allSettled([
    getJson(`${API}/stats`),
    getJson(`${API}/projects?sort=popular&limit=${TRENDING_POOL}`),
  ])
  if (stats.status === 'rejected') console.warn(`prerender: stats unavailable (${stats.reason?.message})`)
  if (pool.status === 'rejected') console.warn(`prerender: trending pool unavailable (${pool.reason?.message})`)
  return {
    projects,
    stats: stats.status === 'fulfilled' ? stats.value : null,
    trendingPool: pool.status === 'fulfilled' ? pool.value.projects || [] : null,
  }
}

// Same window and score as the live /trending page: src/lib/trending.ts,
// rankByTrending(projects, 'week'). prerender.test.mjs fails if the two disagree.
const COMMENT_WEIGHT = 2
const TRENDING_POOL = 50 // MIN_TRENDING_POOL_SIZE
const GRAVITY = 1.8
const GRAVITY_OFFSET = 2

export function rankTrendingWeek(projects, now = new Date()) {
  const cutoff = new Date(now)
  cutoff.setDate(cutoff.getDate() - 7)
  const score = (p) => {
    const created = p.created || now
    const ageHours = Math.max(now.getTime() - created.getTime(), 0) / 3_600_000
    return (p.votes + p.comments * COMMENT_WEIGHT) / Math.pow(ageHours + GRAVITY_OFFSET, GRAVITY)
  }
  return projects
    .filter((p) => p.created && p.created >= cutoff)
    .map((p) => ({ p, s: score(p) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.p)
}

// ---------------------------------------------------------------- HTML helpers

function replaceOnce(html, re, value, label) {
  if (!re.test(html)) throw new Error(`prerender: template is missing ${label}`)
  // A function replacer inserts the value literally; a string would expand $& $1 $$.
  return html.replace(re, () => value)
}

export function setHead(html, { title, description, url, type = 'website', jsonLd }) {
  const t = esc(title)
  const d = esc(description)
  html = replaceOnce(html, /<title>[^<]*<\/title>/, `<title>${t}</title>`, '<title>')
  html = replaceOnce(html, /<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${d}" />`, 'meta description')
  html = replaceOnce(html, /<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${esc(url)}" />`, 'canonical')
  html = replaceOnce(html, /<meta property="og:type" content="[^"]*" \/>/, `<meta property="og:type" content="${type}" />`, 'og:type')
  for (const k of ['og:url', 'twitter:url']) {
    html = replaceOnce(html, new RegExp(`<meta property="${k}" content="[^"]*" />`), `<meta property="${k}" content="${esc(url)}" />`, k)
  }
  for (const k of ['og:title', 'twitter:title']) {
    html = replaceOnce(html, new RegExp(`<meta property="${k}" content="[^"]*" />`), `<meta property="${k}" content="${t}" />`, k)
  }
  for (const k of ['og:description', 'twitter:description']) {
    html = replaceOnce(html, new RegExp(`<meta property="${k}" content="[^"]*" />`), `<meta property="${k}" content="${d}" />`, k)
  }
  if (jsonLd) {
    // Escape "<" so a project text field can never close the script element.
    const ld = JSON.stringify(jsonLd).replace(/</g, '\\u003c')
    html = html.replace('</head>', () => `    <script type="application/ld+json" data-prerender>${ld}</script>\n  </head>`)
  }
  return html
}

const MAIN_RE = /<!--FALLBACK-MAIN-START-->[\s\S]*<!--FALLBACK-MAIN-END-->/

export function setMain(html, inner) {
  return replaceOnce(html, MAIN_RE, `<!--FALLBACK-MAIN-START-->\n${inner}\n<!--FALLBACK-MAIN-END-->`, 'FALLBACK-MAIN markers')
}

export function countsSentence(stats, asOf) {
  const n = (v) => (Number.isFinite(v) ? v : null)
  const projects = n(stats?.projects)
  const users = n(stats?.users)
  if (projects === null || users === null) return null
  return `As of ${monthYear(asOf)}, the catalog holds ${projects} active projects across 8 categories from ${users} registered members.`
}

function projectItem(p) {
  const tag = p.tagline ? ` — ${esc(p.tagline)}` : ''
  return `              <li><a href="/project/${p.id}" style="${A}">${esc(p.name)}</a>${tag}</li>`
}

export function projectPage(template, p) {
  const url = `${SITE}/project/${p.id}`
  const description = (p.tagline || p.description || `${p.name} on IlliniHunt`).slice(0, 300)
  const links = [
    p.website && `<li><a href="${esc(p.website)}" style="${A}" rel="nofollow ugc">Project website</a></li>`,
    p.github && `<li><a href="${esc(p.github)}" style="${A}" rel="nofollow ugc">Source code</a></li>`,
  ].filter(Boolean).join('\n')
  const dates = [
    p.created && `Posted <time datetime="${p.created.toISOString()}">${longDate(p.created)}</time>`,
    p.updated && `updated <time datetime="${p.updated.toISOString()}">${longDate(p.updated)}</time>`,
  ].filter(Boolean).join(', ')
  const paras = p.description
    ? p.description.split(/\n{2,}/).map((t) => `            <p>${esc(t.trim()).replace(/\n/g, '<br />')}</p>`).join('\n')
    : ''
  const inner = `            <article>
            <h1 style="${H1}">${esc(p.name)}</h1>
            ${p.tagline ? `<p style="${MUTED};font-size:1.1rem;margin:0 0 1rem">${esc(p.tagline)}</p>` : ''}
            <p style="${MUTED};font-size:.9rem">${p.category ? `Category: ${esc(p.category)} · ` : ''}${p.votes} upvote${p.votes === 1 ? '' : 's'}${dates ? ` · ${dates}` : ''}</p>
            <h2 style="${H2}">About this project</h2>
${paras || '            <p>No description yet.</p>'}
            ${links ? `<h2 style="${H2}">Links</h2>\n            <ul style="padding-left:1.15rem">\n${links}\n            </ul>` : ''}
            <p style="margin-top:2rem">This project is listed on IlliniHunt, a launch board for the University of Illinois Urbana-Champaign. <a href="/" style="${A}">Browse all projects</a> or see <a href="/trending" style="${A}">what is trending</a>.</p>
            </article>`
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CreativeWork',
    '@id': `${url}#project`,
    url,
    name: p.name,
    headline: p.name,
    ...(p.tagline && { abstract: p.tagline }),
    ...(p.description && { description: p.description.slice(0, 1000) }),
    ...(p.category && { genre: p.category }),
    ...(p.image && { image: p.image }),
    ...(p.created && { datePublished: p.created.toISOString() }),
    ...(p.updated && { dateModified: p.updated.toISOString() }),
    ...((p.website || p.github) && { sameAs: [p.website, p.github].filter(Boolean) }),
    isPartOf: { '@id': `${SITE}/#website` },
    inLanguage: 'en-US',
  }
  let html = setHead(template, {
    title: `${p.name} — IlliniHunt`,
    description,
    url,
    type: 'article',
    jsonLd,
  })
  return setMain(html, inner)
}

// trending: ranked list, or null when the data could not be loaded at build time.
export function trendingPage(template, trending, asOf) {
  const items = (trending || []).map(projectItem).join('\n')
  const inner = `            <h1 style="${H1}">Trending projects on IlliniHunt</h1>
            <p>University of Illinois projects posted in the last seven days, ranked by momentum. The score is (upvotes + 2 × comments) divided by (hours since posting + 2) raised to the power 1.8, so recent activity beats old vote totals. The live page can also show today, this month, or all time.</p>
            <p style="${MUTED};font-size:.9rem">This week's ranking as of <time datetime="${asOf.toISOString()}">${longDate(asOf)}</time>. The live page updates continuously.</p>
            ${items ? `<ol style="padding-left:1.4rem">\n${items}\n            </ol>` : trending ? `<p>No projects qualified for this week's ranking. <a href="/" style="${A}">Browse all projects</a>, newest first.</p>` : `<p>The trending list could not be loaded when this page was built. <a href="/" style="${A}">Browse all projects</a>.</p>`}`
  const html = setHead(template, {
    title: 'Trending projects — IlliniHunt',
    description: 'University of Illinois projects ranked by recent upvote momentum on IlliniHunt.',
    url: `${SITE}/trending`,
  })
  return setMain(html, inner)
}

export function homePage(template, recent, counts) {
  let html = template
  html = html.replace('<!--FALLBACK-COUNTS-->', () => (counts ? `            <p>${esc(counts)}</p>` : ''))
  const list = recent.length
    ? `            <h2 style="${H2}">Recent projects</h2>\n            <ul style="padding-left:1.15rem">\n${recent.map(projectItem).join('\n')}\n            </ul>`
    : ''
  return html.replace('<!--FALLBACK-PROJECTS-->', () => list)
}

// Listing pages get no lastmod: their content (counts, the weekly window) changes without
// any project changing, so no project date describes them truthfully.
export function sitemap(projects) {
  const staticUrls = [
    ['/', 'daily', '1.0'],
    ['/trending', 'daily', '0.9'],
    ['/collections/discover', 'weekly', '0.7'],
    ['/developers', 'monthly', '0.8'],
    ['/docs', 'monthly', '0.7'],
    ['/about', 'monthly', '0.7'],
    ['/contact', 'yearly', '0.5'],
    ['/privacy', 'yearly', '0.4'],
  ]
  const row = (loc, freq, prio, lastmod) => `  <url>\n    <loc>${esc(SITE + loc)}</loc>\n${lastmod ? `    <lastmod>${isoDay(lastmod)}</lastmod>\n` : ''}    <changefreq>${freq}</changefreq>\n    <priority>${prio}</priority>\n  </url>`
  const rows = [
    ...staticUrls.map((u) => row(...u)),
    ...projects.map((p) => row(`/project/${p.id}`, 'weekly', '0.6', p.updated)),
  ]
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join('\n')}\n</urlset>\n`
}

// Insert one exact route per project before the /project/* catch-all. Keeps the
// newest projects if the 20 KB limit would be exceeded; the rest fall back to the SPA.
export function buildConfig(base, projects) {
  const routes = base.routes || []
  const at = routes.findIndex((r) => r.route === '/project/*')
  if (at < 0) throw new Error('prerender: base config has no /project/* route')
  const trendingIdx = routes.findIndex((r) => r.route === '/trending')
  if (trendingIdx < 0) throw new Error('prerender: base config has no /trending route')
  const r = routes.map((x, i) => (i === trendingIdx ? { ...x, rewrite: '/trending.html' } : x))
  const route = (p) => ({ route: `/project/${p.id}`, rewrite: `/project/${p.id}.html` })
  const make = (list) => {
    const out = r.slice()
    out.splice(at, 0, ...list.map(route))
    return JSON.stringify({ ...base, routes: out })
  }
  // One pass: each added route costs its own JSON plus one comma. Newest projects first.
  const baseBytes = Buffer.byteLength(make([]))
  if (baseBytes > CONFIG_LIMIT) throw new Error('prerender: base config alone exceeds the SWA size limit')
  let budget = CONFIG_LIMIT - baseBytes
  let kept = 0
  for (const p of projects) {
    const cost = Buffer.byteLength(JSON.stringify(route(p))) + 1
    if (cost > budget) break
    budget -= cost
    kept += 1
  }
  const out = make(projects.slice(0, kept))
  if (Buffer.byteLength(out) > CONFIG_LIMIT) throw new Error('prerender: config size budget miscalculated')
  return { json: out, routed: projects.slice(0, kept) }
}

// --------------------------------------------------------------------- main

async function main() {
  const template = await readFile(path.join(DIST, 'index.html'), 'utf8')
  const base = JSON.parse(await readFile(path.join(ROOT, 'staticwebapp.config.base.json'), 'utf8'))
  delete base.$schema

  let data = { projects: [], stats: null, trendingPool: null }
  try {
    data = await loadData(await resolveApi())
  } catch (err) {
    console.warn(`prerender: API unavailable, writing static-only output (${err.message})`)
  }

  const seen = new Set()
  const projects = (data.projects || []).map(cleanProject).filter((p) => p && !seen.has(p.id) && seen.add(p.id))
  projects.sort((a, b) => (b.created?.getTime() ?? 0) - (a.created?.getTime() ?? 0))
  const pool = data.trendingPool ? data.trendingPool.map(cleanProject).filter(Boolean) : null
  const trending = pool ? rankTrendingWeek(pool, NOW) : null
  const counts = countsSentence(data.stats, NOW)

  const { json, routed } = buildConfig(base, projects)
  if (routed.length < projects.length) {
    console.warn(`prerender: config size limit — ${projects.length - routed.length} older projects use the SPA shell`)
  }

  await mkdir(path.join(DIST, 'project'), { recursive: true })
  for (const p of routed) {
    await writeFile(path.join(DIST, 'project', `${p.id}.html`), projectPage(template, p))
  }
  await writeFile(path.join(DIST, 'trending.html'), trendingPage(template, trending, NOW))
  await writeFile(path.join(DIST, 'index.html'), homePage(template, projects.slice(0, 12), counts))
  await writeFile(path.join(DIST, 'staticwebapp.config.json'), json)

  // Every active project: the config size limit only decides which ones get a static page.
  await writeFile(path.join(DIST, 'sitemap.xml'), sitemap(projects))

  const llmsPath = path.join(DIST, 'llms.txt')
  const llms = await readFile(llmsPath, 'utf8')
  if (!llms.includes('{{CATALOG_COUNTS}}')) throw new Error('prerender: llms.txt has no {{CATALOG_COUNTS}} token')
  await writeFile(llmsPath, llms.replace('{{CATALOG_COUNTS}}', () => counts || 'The catalog is small.'))

  console.log(`prerender: ${routed.length} project pages, ${trending ? trending.length : 'no'} trending, counts ${counts ? 'dated' : 'omitted'}, config ${Buffer.byteLength(json)} bytes`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
