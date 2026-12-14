import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import posthog from 'posthog-js'
import App from './App.tsx'
import './web/index.css'

const posthogKey = import.meta.env.VITE_PUBLIC_POSTHOG_KEY
if (posthogKey) {
  posthog.init(posthogKey, {
    api_host:
      import.meta.env.VITE_PUBLIC_POSTHOG_HOST || 'https://us.i.posthog.com',
    person_profiles: 'identified_only',
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: '.ph-no-capture',
    },
    debug: false,
  })
}

// if (import.meta.env.DEV) {
;(window as Window & { posthog?: typeof posthog }).posthog = posthog
// }

import { ModeProvider } from './web/context/ModeContext.tsx'

// 1. Handshake: Capture token from URL BEFORE anything else
if (typeof window !== 'undefined') {
  const params = new URLSearchParams(window.location.search)
  const urlToken = params.get('token') || params.get('t')

  // ── Zero-Trust Token Validation Boundary ───────────────────────────────────
  // Enforce strict 16-128 character alphanumeric + hyphen/underscore format
  const isValidToken = urlToken && /^[a-zA-Z0-9_-]{16,128}$/.test(urlToken)

  if (isValidToken) {
    sessionStorage.setItem('CONCATENATOR_TOKEN', urlToken)
    // Clean URL to prevent token leaking in bookmarks/history
    const newUrl = window.location.pathname + window.location.hash
    window.history.replaceState({}, '', newUrl)
    console.log('[SECURITY] Ephemeral zero-trust token synchronously hydrated.')
  } else if (urlToken) {
    console.warn('[SECURITY] Malformed token rejected at perimeter.')
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ModeProvider>
      <App />
    </ModeProvider>
  </StrictMode>
)
