import { describe, it, expect } from 'vitest'
import { sanitizeUrl } from './sanitize'

describe('sanitizeUrl', () => {
  it('keeps http(s) links whatever the scheme case, so API-valid links stay clickable', () => {
    expect(sanitizeUrl('HTTPS://example.org/a')).toBe('HTTPS://example.org/a')
    expect(sanitizeUrl('Http://example.org')).toBe('Http://example.org')
  })
  it('still blocks executable schemes', () => {
    expect(sanitizeUrl('javascript:alert(1)')).toBe('')
    expect(sanitizeUrl('JavaScript:alert(1)')).toBe('')
    expect(sanitizeUrl('data:text/html,x')).toBe('')
  })
})
