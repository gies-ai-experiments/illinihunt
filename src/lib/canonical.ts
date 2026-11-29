const SITE = 'https://illinihunt.org'

/** The canonical URL for a path: the site origin plus the path, without query or trailing slash. */
export function canonicalFor(pathname: string): string {
  const clean = pathname.replace(/\/+$/, '')
  return `${SITE}${clean || '/'}`
}
