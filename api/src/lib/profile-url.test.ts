import { describe, it, expect } from 'vitest'
import { validProfileUrl as valid } from './profile-url.js'

describe('validProfileUrl', () => {
  it('rejects executable schemes, credentials, non-strings and oversize values', () => {
    for (const v of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,bad', 'file:///etc/passwd',
      'https://name:pass@example.test', {}, 42, 'x'.repeat(2049), 'not a url', 'https:github.com/user', 'https:/example.test']) {
      expect(valid(v, 'website_url')).toBe(false)
    }
  })
  it('rejects look-alike hosts for github and linkedin', () => {
    expect(valid('https://github.com.evil.test/a', 'github_url')).toBe(false)
    expect(valid('https://evil.test/?linkedin.com', 'linkedin_url')).toBe(false)
    expect(valid('https://notlinkedin.com/in/x', 'linkedin_url')).toBe(false)
    expect(valid('https:github.com/user', 'github_url')).toBe(false)
  })
  it('accepts normal links and clearing a field', () => {
    for (const v of ['', null, undefined, 'https://example.test', 'http://example.test']) {
      expect(valid(v, 'website_url')).toBe(true)
    }
    expect(valid('https://github.com/user', 'github_url')).toBe(true)
    expect(valid('HTTPS://github.com/user', 'github_url')).toBe(true)
    expect(valid('https://www.linkedin.com/in/test', 'linkedin_url')).toBe(true)
  })
})
