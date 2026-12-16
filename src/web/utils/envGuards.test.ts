import { describe, it, expect } from 'vitest'
import { isSampleProjectEnabled } from './envGuards'

describe('isSampleProjectEnabled', () => {
  it('returns true on Vercel Preview deployments regardless of host/port', () => {
    expect(
      isSampleProjectEnabled(true, {
        hostname: 'concatenator-git-feat.vercel.app',
        port: '',
      })
    ).toBe(true)
  })

  it('returns true on local npx vite preview (localhost:4173 and 127.0.0.1:4173)', () => {
    expect(
      isSampleProjectEnabled(false, { hostname: 'localhost', port: '4173' })
    ).toBe(true)
    expect(
      isSampleProjectEnabled(false, { hostname: '127.0.0.1', port: '4173' })
    ).toBe(true)
  })

  it('returns false on Vercel Production custom domain', () => {
    expect(
      isSampleProjectEnabled(false, {
        hostname: 'concatenator.kolla-engineering-labs.dev',
        port: '',
      })
    ).toBe(false)
  })

  it('returns false on local Vite dev server (5173) and local CLI server (3000)', () => {
    expect(
      isSampleProjectEnabled(false, { hostname: '127.0.0.1', port: '5173' })
    ).toBe(false)
    expect(
      isSampleProjectEnabled(false, { hostname: '127.0.0.1', port: '3000' })
    ).toBe(false)
  })
})
