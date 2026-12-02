import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The organisation's logo (DENDO, 2026-10-16).
 *
 * One upload changes the panel, the employee website, the payslip and the
 * browser tab. The failure to guard against is the blank one: a logo that is
 * missing, slow or deleted must leave the bundled mark, never an empty space
 * — this sits on the sign-in page, where a gap reads as a broken site.
 *
 * The shared setup mocks this query for every other test file; here the point
 * IS the query, so it is mocked with its own values.
 */
const branding = vi.fn()

vi.mock('@/features/branding/brandingApi', async () => ({
  ...(await vi.importActual<object>('@/features/branding/brandingApi')),
  useBrandingQuery: () => branding(),
}))

const { BrandLogo, DEFAULT_LOGO } = await import('../BrandLogo')

beforeEach(() => {
  vi.clearAllMocks()
  branding.mockReturnValue({ data: { logoUrl: null } })
  document.head.innerHTML = '<link rel="icon" href="/brand/dendo-logo.png" />'
})

const favicon = () => document.querySelector<HTMLLinkElement>("link[rel='icon']")!

describe('BrandLogo', () => {
  it('shows the bundled mark when nothing has been uploaded', () => {
    render(<BrandLogo />)
    expect(screen.getByRole('presentation')).toHaveAttribute('src', DEFAULT_LOGO)
  })

  it('shows the uploaded logo once there is one', () => {
    branding.mockReturnValue({ data: { logoUrl: '/api/v1/branding/logo/abc' } })
    render(<BrandLogo />)
    expect(screen.getByRole('presentation')).toHaveAttribute('src', '/api/v1/branding/logo/abc')
  })

  // While the request is in flight there is still a logo on the page.
  it('shows the bundled mark while the request is in flight', () => {
    branding.mockReturnValue({ data: undefined })
    render(<BrandLogo />)
    expect(screen.getByRole('presentation')).toHaveAttribute('src', DEFAULT_LOGO)
  })

  it('is decorative by default, and nameable where it stands alone', () => {
    const { rerender } = render(<BrandLogo />)
    expect(screen.getByRole('presentation')).toHaveAttribute('alt', '')

    rerender(<BrandLogo alt="Dendo People" />)
    expect(screen.getByAltText('Dendo People')).toBeInTheDocument()
  })

  // An uploaded file can disappear from storage; a broken-image icon in the
  // sidebar would be worse than the mark we ship with.
  it('falls back to the bundled mark if the uploaded one fails to load', () => {
    branding.mockReturnValue({ data: { logoUrl: '/api/v1/branding/logo/gone' } })
    render(<BrandLogo />)
    const image = screen.getByRole('presentation') as HTMLImageElement

    image.dispatchEvent(new Event('error', { bubbles: false }))
    expect(image.getAttribute('src')).toContain(DEFAULT_LOGO)
  })

  it('does not loop when the bundled mark is itself unavailable', () => {
    render(<BrandLogo />)
    const image = screen.getByRole('presentation') as HTMLImageElement
    image.dispatchEvent(new Event('error'))
    expect(image.getAttribute('src')).toContain(DEFAULT_LOGO)
  })

  describe('the browser tab', () => {
    it('is left alone unless asked', () => {
      branding.mockReturnValue({ data: { logoUrl: '/api/v1/branding/logo/abc' } })
      render(<BrandLogo />)
      expect(favicon().getAttribute('href')).toBe('/brand/dendo-logo.png')
    })

    it('follows the logo on the layouts that ask', () => {
      branding.mockReturnValue({ data: { logoUrl: '/api/v1/branding/logo/abc' } })
      render(<BrandLogo updateFavicon />)
      expect(favicon().href).toContain('/api/v1/branding/logo/abc')
    })

    // Otherwise signing out would leave the tab wearing an organisation's logo
    // for whoever opens the page next.
    it('puts the tab icon back when the layout goes away', () => {
      branding.mockReturnValue({ data: { logoUrl: '/api/v1/branding/logo/abc' } })
      const { unmount } = render(<BrandLogo updateFavicon />)
      expect(favicon().href).toContain('/api/v1/branding/logo/abc')

      unmount()
      expect(favicon().href).toContain('/brand/dendo-logo.png')
    })
  })
})
