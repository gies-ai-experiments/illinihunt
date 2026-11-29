export function validProfileUrl(value: unknown, field: string): boolean {
  if (value === undefined || value === null || value === '') return true
  if (typeof value !== 'string' || value.length > 2048) return false
  // Require the explicit prefix the display code checks; new URL() would also accept 'https:host'.
  if (!/^https?:\/\//i.test(value)) return false
  try {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return false
    if (field === 'github_url' && !['github.com', 'www.github.com'].includes(url.hostname)) return false
    if (field === 'linkedin_url' && url.hostname !== 'linkedin.com' && !url.hostname.endsWith('.linkedin.com')) return false
    return true
  } catch { return false }
}
