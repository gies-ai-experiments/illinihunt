import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { CanonicalLink } from './CanonicalLink'
import { canonicalFor } from '@/lib/canonical'

describe('CanonicalLink', () => {
  it('normalises paths', () => {
    expect(canonicalFor('/')).toBe('https://illinihunt.org/')
    expect(canonicalFor('/trending/')).toBe('https://illinihunt.org/trending')
  })
  it('points the canonical at the current route, not the homepage', () => {
    document.head.innerHTML = '<link rel="canonical" href="https://illinihunt.org/" />'
    render(<MemoryRouter initialEntries={['/project/abc']}><CanonicalLink /></MemoryRouter>)
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://illinihunt.org/project/abc')
  })
})
