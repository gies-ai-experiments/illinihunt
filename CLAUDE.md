# CLAUDE.md - Quick Reference

**Be critical and challenge suggestions that might lead to poor code quality, security issues, or architectural problems.**

## Project Essentials

**IlliniHunt V2** - Product Hunt for University of Illinois
**Live**: https://illinihunt.org + https://www.illinihunt.org (Cloudflare DNS-only CNAMEs → Azure Static Web Apps `polite-desert-0406a5c10.7.azurestaticapps.net`) · API https://illinihunt.azurewebsites.net · fully off Vercel and Supabase
**Repo**: https://github.com/gies-ai-experiments/illinihunt
**Stack**: React 18 + TypeScript (Vite) → Express + Prisma API → Azure Postgres 18 + Azure Blob + Entra ID auth
**Azure**: subscription `urbana-business-disruptionlab`, resource group `DL_ResourceGroup_01` (northcentralus)

> ### ⚠️ `main` is the deploy branch (since 2026-11-29)
>
> Every push to `main` deploys the frontend to production (`azure-static-web-apps.yml` → SWA
> `illinihunt-dev`), and a push that touches `api/**` also ships a new API image. Work on a
> branch and merge by PR; merging is a production deploy and needs Vishal's yes.
>
> Until 2026-11-29 the deploy branch was **`azure-migration`**, where the Supabase → Azure
> migration was built; `main` held the stale Supabase frontend. PR merged `azure-migration` into
> `main`, moved both deploy workflows and the SWA branch setting to `main`, and retired
> `azure-migration` (tag `azure-migration-final`). Older docs, issues and session logs that say
> "azure-migration" mean today's `main`.
>
> **The API deploys as a CONTAINER — not a slot swap.** Production `illinihunt` runs
> `DOCKER|illinihuntdevacr.azurecr.io/illinihunt-api:latest`. `azure-webapp-api.yml` builds
> `api/Dockerfile`, pushes `:latest` + `:<sha>` to ACR, and the enabled webhook `illinihuntapicd`
> (scoped to `illinihunt-api:latest`) posts to production's docker hook; the pull lands in ~30s.
> Rollback = re-tag the previous image as `:latest`.
>
> The `staging` slot is **NODE|22-lts**, a code deploy — *not* swap-compatible with a DOCKER
> production, and currently 503. `azure-webapp-api-codebased.yml` targets it and is parked on
> `workflow_dispatch`. **Do not swap that slot into production**: it would replace production's
> container configuration with a code-based one. (Between 2026-06-09 and 2026-08-23 the
> code-based workflow had overwritten the container one, so every `api/**` push deployed to that
> unused slot and production silently kept serving the 2026-06-09 image.)
>
> `api/tsconfig.json` must keep excluding `src/**/*.test.ts`. `vitest` is a *root*
> devDependency, so a dev machine and the CI runner both resolve it by hoisting out of
> `api/node_modules` — but `api/Dockerfile` has no parent to hoist from, so an included test
> file fails the image build and nothing else catches it.
>
> **`staticwebapp.config.json` is generated (2026-11-29).** Edit `staticwebapp.config.base.json`.
> `npm run build` ends with `node scripts/prerender.mjs`, which reads the public read API and
> writes `dist/staticwebapp.config.json` (base + one exact `/project/<id>` route per active
> project, before the `/project/*` SPA catch-all), `dist/project/<id>.html`, `dist/trending.html`,
> `dist/sitemap.xml` and the dated counts in `dist/index.html` and `dist/llms.txt`. SWA caps the
> config at 20 KB; the script keeps the newest projects under 19.5 KB (about 190 routes) and the
> rest fall back to the SPA shell. A deleted or hidden project stays in the prerendered HTML
> until the next build. **Accepted by Vishal 2026-11-29** (PR #99): the listed projects link to
> apps on their own subdomains, nothing critical, so no scheduled rebuild. After a takedown
> request, rebuild by merging to `main`, which is a production deploy and needs his yes. If the API is down at build time the build still passes, with
> static-only output.


> **Migrated off Supabase + Vercel (2026-06).** The app no longer uses Supabase or Vercel. Auth is Microsoft Entra ID (UIUC tenant) via MSAL; data is a dedicated `illinihunt` database on the shared `dl-postgresqlserver-01` server; images are in Azure Blob `illinihuntdevsa`. The React SPA talks to a new Express API (`api/` subdir), never to the DB directly. The old `illinihunt-dev-db` Postgres is deleted (gone from `az postgres flexible-server list`, 2026-11-29). See [`docs/superpowers/specs/2026-05-26-azure-migration-design.md`](docs/superpowers/specs/2026-05-26-azure-migration-design.md).

## Quick Setup

```bash
# Clone & Install
git clone <repo> && cd illinihunt && npm install   # frontend
cd api && npm install                              # API

# Frontend env (.env.local) — Entra + API URL
VITE_AZURE_TENANT_ID=44467e6f-462c-4ea2-823f-7800de5434e3
VITE_AZURE_CLIENT_ID=02e095d4-b4f4-4209-86e7-56574e08cd11
VITE_API_URL=https://illinihunt.azurewebsites.net/api   # or http://localhost:3000/api for local

# API env (api/.env) — see api/.env.example (DATABASE_URL, AZURE_*, ADMIN_EMAILS)

# Verify & Run
npm run type-check && npm run build && npm run dev   # frontend on :5173
cd api && npm run dev                                # API on :3000
```

## Essential Commands

```bash
# Frontend
npm run dev          # Vite dev server (localhost:5173)
npm run build        # Production build (esbuild minifier — NOT terser; see vite.config notes)
npm run type-check   # TypeScript validation
npm run lint         # Code quality check

# API (api/)
cd api && npm run dev          # tsx watch on :3000
cd api && npm run build        # tsc → dist/
cd api && npm run prisma:pull  # re-introspect schema from DATABASE_URL
cd api && npm run prisma:generate

# Deploy: merge a PR to `main` — GitHub Actions deploys both halves (production; needs Vishal's yes).
#   .github/workflows/azure-static-web-apps.yml  → frontend → SWA
#   .github/workflows/azure-webapp-api.yml        → API image → ACR → App Service auto-pulls
```

## Architecture Overview

- **Auth**: Microsoft Entra ID (UIUC tenant) via MSAL redirect flow. The `@illinois.edu` restriction is enforced by the single-tenant app registration. API validates Entra JWTs against the tenant JWKS; admin gating is an email allowlist (`ADMIN_EMAILS`), ported from the old `is_admin()` PL/pgSQL function.
- **Database**: `illinihunt` DB on shared `dl-postgresqlserver-01` (Postgres 18). Scoped role `illinihunt_user` owns only this DB. Vote-count triggers + functions carried over. RLS was dropped — authorization now lives in the Express handlers.
- **API**: Express + Prisma (`api/`), containerized (debian-slim, not alpine — Prisma needs OpenSSL 3), on Azure App Service `illinihunt` pulling from ACR `illinihuntdevacr`.
- **Storage**: Azure Blob `illinihuntdevsa`, container `project-images`, public-read. Uploads stream through `POST /api/upload/image`.
- **Frontend**: React 18, TypeScript, Vite, Tailwind, shadcn/ui — on Azure Static Web Apps. Realtime votes replaced by 30s polling against `/api/votes/batch`.
- **Deployment**: merge to `main` → GitHub Actions → SWA (frontend) + ACR→App Service (API). `illinihunt.org` and `www` are Cloudflare DNS-only CNAMEs to SWA (cut over 2026-06-09, #96), so the `illinihunt-reverse-proxy` worker is bypassed for them.

## Current Focus (updated 2026-11-29)
- [ ] **Sole-copy backup posture** (follow-on from #93): Azure Postgres `dl-postgresqlserver-01` is the only copy of the student data. It has 35-day PITR but geo-redundant backup is Disabled and there is no HA. Geo-redundancy cannot be retrofitted to an existing Flexible Server, so set up a scheduled logical `pg_dump` to Blob.
- [ ] **Verify the submit flow end-to-end before semester traffic.** No projects or comments since the June cutover, so the Azure/Entra submission path has never been exercised by a real user. While signed in, also check the 2026-11-29 link validation: saving `javascript:alert(1)` as a profile website must fail with "Invalid website_url".
- [ ] **Backend hardening, issue #98**: Key Vault for `DATABASE_URL`/secret conn strings; drop `localhost:5173` from prod CORS; optional server-side `@illinois.edu` enforcement (single-tenant admits B2B guests whose UPN is not @illinois.edu).
- [ ] **Rate-limiter key behind the Azure proxy** (deferred by Vishal 2026-11-29): Express `trust proxy` is unset, so every client may share one limiter key (300 req/min for everyone). Unmeasured. Revisit if users report 429s, an agent or script uses the API heavily, or semester traffic arrives. Fix: measure the hop count, then set it (the dropped `TRUST_PROXY_HOPS` hunk from `fixwave/security-sweep` is the starting point).
- [ ] **Sentry**: wire `VITE_SENTRY_DSN` (frontend) + `SENTRY_DSN` (API app setting); instrumentation is in code, it just needs the DSN.
- [ ] **Supabase project `catzwowmxluzwbhdyhnf` and its exposed `SUPABASE_SERVICE_ROLE_KEY`**: the key was exposed during the migration and has not been rotated. The project is not in Vishal's dashboard list (2026-08-23) and both stored tokens 401, but deleted vs paused-in-another-org is unconfirmed (DNS cannot tell paused from deleted), and a paused project restored later would honour the old key. Close only on verified permanent deletion or a rotated key. A fresh personal access token (`GET /v1/projects`) would settle which. Data reconcile is complete (#93): 34 projects / 99 votes match, 23/23 images on Azure Blob.
- [ ] **Manual:** remove the stray `cloudflare-backup-cron.sh` crontab line (still present 2026-11-29); the GitHub Actions backup makes it redundant. **Not `crontab -r`**, which deletes all four jobs. Save first and stop on a failed read: `crontab -l > ~/crontab.bak && grep -v cloudflare-backup-cron ~/crontab.bak > ~/crontab.new`, check that `~/crontab.new` holds the other three jobs, then `crontab ~/crontab.new`.
- [ ] **Delete the empty `illinihunt-dev` resource group** (0 resources, checked 2026-11-29). External delete: needs Vishal's yes.
- [ ] Canonical-host redirect apex↔www: both serve directly; SWA has no native host-based redirect. Minor.
- [ ] Sweep deep docs (README, `AGENTS.md`, `docs/MENTAL_MODEL.md`, `docs/setup/*`) off Vercel+Supabase language.
- [ ] **Rename Entra scope** `Files.Read` → `access_as_user` (cosmetic; update `src/lib/msal-config.ts`).
- [ ] **Hardening**: Azure Monitor alerts (Postgres CPU, App Service 5xx, Blob 4xx); tighten firewall once egress confirmed.
- [ ] **Collections API**: `src/lib/services/collections.ts` mutations are still stubbed (read works); implement the Express handlers when collections UI is needed.
- [ ] Testing framework + accessibility/regression coverage for collection flows.

## Roadmap
- [x] Search & filtering system
- [x] Trending algorithm with analytics
- [x] Admin moderation tools
- [x] Project submission flow overhaul (PRs #78–#92): image upload reliability + full Sentry observability stack + funnel instrumentation
- [ ] Testing framework
- [ ] See: [Improvement Roadmap](docs/IMPROVEMENT_ROADMAP.md) for full details

## Session Log
### 2026-11-29 — AEO prerender, crawler policy, link-validation security fix
- Completed: **PR #99** AEO: build-time prerender (`scripts/prerender.mjs`) of `/project/<id>` and `/trending` pages, generated `staticwebapp.config.json` and `sitemap.xml`, dated catalog counts, MakerLab-model `robots.txt`, `CanonicalLink`, aria labels. 5 Codex rounds; takedown lag accepted by Vishal (no nightly rebuild). **PRs #100/#101** pinned `claude-code-action` to `claude-sonnet-5-5` on both branches (the `@beta` default model was retired, so claude-review 404'd). **PRs #102/#103** ported the never-merged 2026-11-15 security fix wave: API `validProfileUrl` on project and profile links (profile `javascript:` hrefs were clickable), `sanitizeUrl` on profile and dashboard, CSP `object-src 'none'; base-uri 'self'; frame-ancestors 'self'`, `claude-issue-to-pr.yml` disabled. All deployed and verified live (`verify-agentic.sh`: 66 ok; ACR `:latest` digest matched the merge commit). Deleted branches `claude/issue-25-20250807-0453` and `fixwave/security-sweep`, and the nightly-prerender worktree. Merged `azure-migration` into `main` and made `main` the deploy branch (workflows, SWA branch setting, docs).
- Next: (1) manually test link validation signed in: save `javascript:alert(1)` as a profile website, expect "Invalid website_url" (not verified, needs auth). (2) Rate-limiter proxy item in Current Focus. (3) Open issues #98 Key Vault hardening, #94 job board (@sahibbedi), #93 Azure port. (4) PR #99 follow-ups (sort tie-breaker past 100 projects, project shell past ~190 routes, verify 5b on static-only builds), all unreachable at 34 projects.

## Quick Troubleshooting

```bash
# Type errors after schema changes — re-introspect Prisma from the live DB
cd api && npm run prisma:pull && npm run prisma:generate && npm run type-check

# Port conflicts
npx kill-port 5173

# Health check
npm run type-check && npm run build && echo "✅ Ready"
```

### Cloudflare + Vercel Issues

**Symptom**: Site works on Firefox but Chrome/Safari show "Expected JavaScript but got text/html" errors

**Cause**: Cloudflare CDN caches responses for up to 1 year (`max-age=31536000`). If you deploy a fix for routing issues, Cloudflare still serves old broken responses.

**Solution**: Purge Cloudflare cache after Vercel deployments
1. Login to Cloudflare dashboard
2. Select `illinihunt.org` domain
3. Go to: Caching → Configuration → Purge Everything
4. Wait 30 seconds, then hard refresh browser

**Prevention**: The `vercel.json` rewrite pattern `/:path((?!.*\\.).*)` excludes files with dots from SPA routing. Don't change this pattern without testing - Vercel has limited regex support and Cloudflare proxying breaks auto-detection.

## Documentation Structure

**Quick Access:**
- **[CLAUDE.md](CLAUDE.md)** - This quick reference (start here!)
- **[docs/INDEX.md](docs/INDEX.md)** - Complete documentation index
- **[README.md](README.md)** - Project overview

**Key Guides:**
- **[docs/MENTAL_MODEL.md](docs/MENTAL_MODEL.md)** - Architecture deep dive
- **[docs/IMPROVEMENT_ROADMAP.md](docs/IMPROVEMENT_ROADMAP.md)** - Planned enhancements
- **[docs/setup/CUSTOM_DOMAIN_SETUP.md](docs/setup/CUSTOM_DOMAIN_SETUP.md)** - Cloudflare domain config
- **[docs/setup/OAUTH_REDIRECT_FIX.md](docs/setup/OAUTH_REDIRECT_FIX.md)** - OAuth configuration

## Performance Best Practices

### Data Fetching Patterns

**❌ Anti-pattern: Waterfall Loading**
```typescript
// BAD: Sequential fetches create slow loading
useEffect(() => {
  loadAuth() // Wait 500ms
}, [])

useEffect(() => {
  if (auth) loadProject() // Wait 300ms
}, [auth])

useEffect(() => {
  if (project) loadCategories() // Wait 200ms
}, [project])
// Total: ~1000ms
```

**✅ Pattern: Cached + Parallel Loading**
```typescript
// GOOD: Use cached hooks and load in parallel
const { categories } = useCategories() // Cached, instant after first load
const { user } = useAuth() // Load in parallel

useEffect(() => {
  if (user) loadProject() // Only wait for auth
}, [user])
// Total: ~500-700ms
```

### When to Cache Data

**Always cache:**
- Categories (rarely change)
- Static configuration data
- User preferences

**Use `useCategories` hook:**
```typescript
import { useCategories } from '@/hooks/useCategories'

function MyComponent() {
  const { categories, loading } = useCategories() // Auto-cached
}
```

**Location**: `src/hooks/useCategories.ts` (5-min in-memory cache)

## Before Committing

```bash
npm run type-check && npm run build && npm run lint
grep -r "console.log" src/  # Minimize debug logs
```

**All changes**: Apply via Supabase migrations → Regenerate types → Test → Deploy
