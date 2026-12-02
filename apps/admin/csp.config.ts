/**
 * The Content Security Policy, injected into the built page only.
 *
 * It matters because the tokens live in localStorage: a script that should not
 * be running could read them, and `script-src 'self'` is what says which
 * scripts may run. The built bundle has no inline script, no `eval` and no
 * worker, so nothing has to be loosened for it.
 *
 * Injected at BUILD time rather than written into index.html, because the Vite
 * dev server serves that same file and injects its own inline react-refresh
 * script — which `script-src 'self'` blocks, breaking local development with a
 * blank page and no failing test (found 2026-10-15). It still travels with the
 * build and stays in version control, which a header set only in nginx would
 * not.
 *
 * `style-src 'unsafe-inline'` is a real concession: React writes `style=""`
 * attributes for the dashboard charts, and this directive covers those.
 *
 * `img-src` defaults to any https host because profile pictures arrive as
 * signed links from whatever storage is configured, which is not known at
 * build time. That leaves a route for an injected script to exfiltrate through
 * an image URL, so CSP_IMG_SRC can pin it to the real storage origin — set it
 * in CI to close that path. `http:` is deliberately absent: production is
 * https, and local development no longer gets a policy at all.
 *
 * The fallback tests for EMPTY, not just undefined, and that is the whole
 * point of it (found in production 2026-10-27). The deploy passes
 * `CSP_IMG_SRC: ${{ vars.CSP_IMG_SRC }}` and GitHub Actions substitutes an
 * undefined repository variable with an EMPTY STRING rather than leaving it
 * unset — so `??` happily used `''` and shipped `img-src ;`, which tells the
 * browser to allow images from nowhere. Every image on the site was blocked:
 * the logo, the sign-in artwork, profile pictures. Nothing caught it, because
 * a policy that forbids everything is still a valid policy, and local
 * development gets no policy at all.
 *
 * `frame-ancestors` and HSTS are ignored in a meta tag, so nginx sets those
 * two; the snippet is in docs/EMPLOYEE_WEB.md.
 */
export const cspPolicy = () =>
  [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    `img-src ${process.env.CSP_IMG_SRC?.trim() || "'self' data: blob: https:"}`,
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ')
