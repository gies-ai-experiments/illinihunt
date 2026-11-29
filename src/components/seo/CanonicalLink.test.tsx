import { describe, it, expect } from 'vitest'
import { render, act } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { CanonicalLink } from './CanonicalLink'
import { canonicalFor, DEFAULT_TITLE } from '@/lib/canonical'

let go: (to: string) => void = () => {}
function Nav() {
  go = useNavigate()
  return null
}

const prerenderedHead = () => {
  document.head.innerHTML = `
    <title>Project A — IlliniHunt</title>
    <link rel="canonical" href="https://illinihunt.org/project/a" />
    <meta name="description" content="About project A" />
    <meta property="og:title" content="Project A — IlliniHunt" />
    <script type="application/ld+json" data-prerender>{}</script>`
  document.title = 'Project A — IlliniHunt'
}
const canonical = () => document.querySelector('link[rel="canonical"]')?.getAttribute('href')

describe('CanonicalLink', () => {
  it('normalises paths', () => {
    expect(canonicalFor('/')).toBe('https://illinihunt.org/')
    expect(canonicalFor('/trending/')).toBe('https://illinihunt.org/trending')
  })

  it('keeps the prerendered head on the landing page', () => {
    prerenderedHead()
    render(<MemoryRouter initialEntries={['/project/a']}><CanonicalLink /></MemoryRouter>)
    expect(canonical()).toBe('https://illinihunt.org/project/a')
    expect(document.title).toBe('Project A — IlliniHunt')
    expect(document.querySelector('script[data-prerender]')).not.toBeNull()
  })

  it('resets project details after navigating to another route', () => {
    prerenderedHead()
    render(<MemoryRouter initialEntries={['/project/a']}><CanonicalLink /><Nav /></MemoryRouter>)
    act(() => go('/project/b'))
    expect(canonical()).toBe('https://illinihunt.org/project/b')
    expect(document.title).toBe(DEFAULT_TITLE)
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).not.toBe('About project A')
    expect(document.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(DEFAULT_TITLE)
    expect(document.querySelector('script[data-prerender]')).toBeNull()
  })
})
