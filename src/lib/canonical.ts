const SITE = 'https://illinihunt.org'

/** Default head values. They match index.html; prerendered pages override them. */
export const DEFAULT_TITLE = 'IlliniHunt — Discover UIUC Innovation'
export const DEFAULT_DESCRIPTION =
  'Discover projects, apps, and startups built by the University of Illinois Urbana-Champaign community. Students, faculty, and staff showcase their innovation at UIUC. Public read API for agents.'
export const DEFAULT_SHORT_DESCRIPTION =
  'Discover projects, apps, and startups built by the University of Illinois Urbana-Champaign community.'

/** The canonical URL for a path: the site origin plus the path, without query or trailing slash. */
export function canonicalFor(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '')
  return `${SITE}${clean || '/'}`
}
