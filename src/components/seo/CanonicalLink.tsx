import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { canonicalFor } from '@/lib/canonical'

/**
 * Keeps <link rel="canonical"> pointed at the current route. index.html ships a
 * canonical for "/", so without this every client-side route would claim to be a
 * copy of the homepage. Prerendered pages already carry the right value.
 */
export function CanonicalLink() {
  const { pathname } = useLocation()
  useEffect(() => {
    let link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')
    if (!link) {
      link = document.createElement('link')
      link.rel = 'canonical'
      document.head.appendChild(link)
    }
    link.href = canonicalFor(pathname)
  }, [pathname])
  return null
}
