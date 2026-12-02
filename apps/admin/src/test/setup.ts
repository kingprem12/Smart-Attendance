import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

afterEach(cleanup)

/**
 * The organisation's logo is read from the store, and it appears on almost
 * every screen — the sidebar, the sign-in page, the payslip (2026-10-16).
 *
 * Most page tests render a component on its own, without a Provider, so one
 * incidental query would otherwise make every one of them fail on a missing
 * redux context. Mocked once here rather than in each file: the logo is never
 * what a page test is about, and a file that genuinely cares can still mock it
 * with its own value.
 *
 * `null` is the no-logo-uploaded case, so components fall back to the bundled
 * mark — the state a fresh install is in.
 */
vi.mock('@/features/branding/brandingApi', async () => ({
  ...(await vi.importActual<object>('@/features/branding/brandingApi')),
  useBrandingQuery: () => ({ data: { logoUrl: null }, isLoading: false }),
  useUploadLogoMutation: () => [vi.fn(), { isLoading: false }],
  useClearLogoMutation: () => [vi.fn(), { isLoading: false }],
}))

/**
 * The app calls a same-origin base URL ('/api/v1') because Vite proxies it in
 * development and a reverse proxy serves it in production. Node's fetch, which
 * jsdom does not replace, rejects relative URLs outright. Resolving them
 * against the jsdom origin lets tests exercise the real base URL rather than
 * an absolute one invented for tests.
 */
const origin = window.location.origin
const OriginalRequest = globalThis.Request

/**
 * `Request` and `AbortController` come from DIFFERENT REALMS under jsdom.
 *
 * jsdom implements AbortController but not fetch, so `globalThis.Request` stays
 * Node's (undici) while `globalThis.AbortController` becomes jsdom's. undici
 * validates `init.signal` with an `instanceof` check against its own class, so
 * the jsdom signal RTK Query attaches to every request is rejected with
 * "Expected signal to be an instance of AbortSignal" — and the request never
 * reaches fetch at all.
 *
 * The effect was that EVERY request failed before being sent: `onQueryStarted`
 * saw a rejected `queryFulfilled`, so tokens were never stored and the cache
 * was never reset. Two auth tests failed on that; the app code was correct.
 *
 * A foreign signal is therefore dropped rather than passed through. The cost is
 * that aborting an in-flight request does not cancel the underlying fetch IN
 * TESTS — acceptable, since tests stub fetch and resolve immediately, and the
 * alternative is that no request works at all.
 */
/**
 * The signal is dropped by ATTEMPTING the construction and retrying without it,
 * rather than by testing the signal's class. Which class undici considers
 * native is not reliably discoverable from inside the jsdom realm — the obvious
 * probe, `new Request(url).signal.constructor`, hands back the jsdom class and
 * every signal then looks native. Letting undici itself be the judge cannot
 * guess wrong.
 *
 * A plain function rather than a subclass: a derived constructor cannot call
 * `super` twice, so there is no way to retry. Returning an object from a
 * function constructor makes `new` yield that object, and it is a real
 * `Request`, so `instanceof` still holds everywhere.
 */
const RelativeAwareRequest = function (input: RequestInfo | URL, init?: RequestInit) {
  const resolved = typeof input === 'string' && input.startsWith('/') ? origin + input : input
  try {
    return new OriginalRequest(resolved, init)
  } catch (error) {
    if (init?.signal != null && /AbortSignal/.test(String(error))) {
      return new OriginalRequest(resolved, { ...init, signal: undefined })
    }
    throw error
  }
} as unknown as typeof Request

RelativeAwareRequest.prototype = OriginalRequest.prototype
globalThis.Request = RelativeAwareRequest
