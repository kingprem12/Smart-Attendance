import { afterEach, describe, expect, it } from 'vitest'
import { cspPolicy } from '../../csp.config'

/**
 * The Content Security Policy that ships in the built page.
 *
 * Tested because it shipped broken to production on 26 October and blocked
 * every image on the site for a day. The deploy passes
 * `CSP_IMG_SRC: ${{ vars.CSP_IMG_SRC }}`, and GitHub Actions substitutes an
 * undefined repository variable with an EMPTY STRING rather than leaving it
 * unset. The code used `??`, which falls back only on undefined, so the built
 * page carried `img-src ;` — a policy that allows images from nowhere.
 *
 * Nothing caught it: a policy forbidding everything is still a valid policy,
 * the dev server deliberately gets no policy at all, and no test had ever
 * looked at what the build actually emits. This is that test.
 */
const directive = (name: string) =>
  cspPolicy().split(';').map((d) => d.trim()).find((d) => d.startsWith(name))

const ORIGINAL = process.env.CSP_IMG_SRC
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.CSP_IMG_SRC
  else process.env.CSP_IMG_SRC = ORIGINAL
})

describe('the built Content Security Policy', () => {
  it('NEVER LEAVES img-src EMPTY WHEN THE VARIABLE IS AN EMPTY STRING', () => {
    // Exactly what GitHub Actions passes for an undefined repository variable.
    process.env.CSP_IMG_SRC = ''
    expect(directive('img-src')).not.toBe('img-src')
    expect(directive('img-src')).toBe("img-src 'self' data: blob: https:")
  })

  it('treats whitespace as unset too', () => {
    process.env.CSP_IMG_SRC = '   '
    expect(directive('img-src')).toBe("img-src 'self' data: blob: https:")
  })

  it('falls back when the variable is not set at all', () => {
    delete process.env.CSP_IMG_SRC
    expect(directive('img-src')).toBe("img-src 'self' data: blob: https:")
  })

  // The whole reason the variable exists: pinning images to the real storage
  // origin closes a route for exfiltrating data through an image URL.
  it('uses the value when one is genuinely configured', () => {
    process.env.CSP_IMG_SRC = "'self' data: https://s3.ap-south-2.amazonaws.com"
    expect(directive('img-src'))
      .toBe("img-src 'self' data: https://s3.ap-south-2.amazonaws.com")
  })

  // No directive should ever be emitted bare: an empty source list means
  // "nothing", which is how the image bug reached production.
  it('EMITS NO DIRECTIVE WITHOUT A VALUE', () => {
    process.env.CSP_IMG_SRC = ''
    for (const part of cspPolicy().split(';').map((d) => d.trim())) {
      expect(part.split(/\s+/).length, `"${part}" has no value`).toBeGreaterThan(1)
    }
  })

  it('still keeps scripts to our own origin, which is what protects the tokens', () => {
    expect(directive('script-src')).toBe("script-src 'self'")
    expect(directive('object-src')).toBe("object-src 'none'")
  })
})
