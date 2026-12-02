/**
 * Token storage.
 *
 * localStorage, deliberately: the panel is a same-origin SPA behind the same
 * reverse proxy as the API, and the alternative — httpOnly cookies — requires
 * CSRF protection the backend does not currently implement. Revisit together
 * with CSRF, not on its own.
 */
const ACCESS = 'dendo.accessToken'
const REFRESH = 'dendo.refreshToken'
const SUBJECT = 'dendo.subjectType'

export type SubjectType = 'ADMIN' | 'EMPLOYEE'

export const tokens = {
  get access() {
    return localStorage.getItem(ACCESS)
  },
  get refresh() {
    return localStorage.getItem(REFRESH)
  },
  /**
   * Which kind of account is signed in (2026-10-12) — it decides whether the
   * admin panel or the employee pages open.
   *
   * This is a convenience for routing, NOT a permission. Editing it in the
   * browser shows the other set of screens and nothing more: every request
   * they make is refused, because the server reads the account from the token
   * and never from here.
   *
   * A session from before this existed has no value stored. Those were all
   * admin sessions — employees could not sign in to the website — so absent
   * means ADMIN.
   */
  get subject(): SubjectType {
    return localStorage.getItem(SUBJECT) === 'EMPLOYEE' ? 'EMPLOYEE' : 'ADMIN'
  },
  /** `subject` is omitted on a refresh, which keeps whoever is signed in. */
  set(access: string, refresh: string, subject?: SubjectType) {
    localStorage.setItem(ACCESS, access)
    localStorage.setItem(REFRESH, refresh)
    if (subject) localStorage.setItem(SUBJECT, subject)
  },
  clear() {
    localStorage.removeItem(ACCESS)
    localStorage.removeItem(REFRESH)
    localStorage.removeItem(SUBJECT)
  },
}

/** Where each kind of account lands after signing in. */
export const homeFor = (subject: SubjectType) => (subject === 'EMPLOYEE' ? '/my' : '/')
