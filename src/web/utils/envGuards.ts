export interface LocationLike {
  hostname: string
  port: string
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])
const VITE_PREVIEW_PORT = '4173'

export function isSampleProjectEnabled(
  isVercelPreview: boolean = typeof __IS_VERCEL_PREVIEW__ !== 'undefined' &&
    __IS_VERCEL_PREVIEW__,
  loc: LocationLike = window.location
): boolean {
  if (isVercelPreview) return true
  if (loc.hostname.endsWith('.vercel.app')) return true
  return LOCAL_HOSTS.has(loc.hostname) && loc.port === VITE_PREVIEW_PORT
}
