import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import {
  canonicalFor,
  DEFAULT_DESCRIPTION,
  DEFAULT_SHORT_DESCRIPTION,
  DEFAULT_TITLE,
} from '@/lib/canonical'

function setAttr(selector: string, attr: string, value: string, create: () => HTMLElement) {
  let el = document.head.querySelector<HTMLElement>(selector)
  if (!el) {
    el = create()
    document.head.appendChild(el)
  }
  el.setAttribute(attr, value)
}

const meta = (key: 'name' | 'property', name: string) => () => {
  const el = document.createElement('meta')
  el.setAttribute(key, name)
  return el
}

/**
 * Keeps the route-specific head in step with the page being shown.
 *
 * The canonical always follows the current path; index.html ships one for "/", so without
 * this every client-side route would claim to be a copy of the homepage.
 *
 * Prerendered pages (scripts/prerender.mjs) arrive with a project's title, description,
 * Open Graph tags and JSON-LD. Those stay while the visitor is on the page they landed on.
 * After an in-app navigation they no longer describe the page, so they are reset to the
 * site defaults and the prerendered JSON-LD is removed.
 */
export function CanonicalLink() {
  const { pathname } = useLocation()
  const landing = useRef(pathname)

  useEffect(() => {
    const url = canonicalFor(pathname)
    setAttr('link[rel="canonical"]', 'href', url, () => {
      const el = document.createElement('link')
      el.setAttribute('rel', 'canonical')
      return el
    })
    if (pathname === landing.current) return

    landing.current = '\u0000' // once the visitor has moved, every later route resets too
    document.title = DEFAULT_TITLE
    setAttr('meta[name="description"]', 'content', DEFAULT_DESCRIPTION, meta('name', 'description'))
    setAttr('meta[property="og:type"]', 'content', 'website', meta('property', 'og:type'))
    for (const k of ['og:url', 'twitter:url']) {
      setAttr(`meta[property="${k}"]`, 'content', url, meta('property', k))
    }
    for (const k of ['og:title', 'twitter:title']) {
      setAttr(`meta[property="${k}"]`, 'content', DEFAULT_TITLE, meta('property', k))
    }
    for (const k of ['og:description', 'twitter:description']) {
      setAttr(`meta[property="${k}"]`, 'content', DEFAULT_SHORT_DESCRIPTION, meta('property', k))
    }
    document.head.querySelectorAll('script[data-prerender]').forEach((el) => el.remove())
  }, [pathname])

  return null
}
