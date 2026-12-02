import { useEffect } from 'react'
import { useBrandingQuery } from '@/features/branding/brandingApi'
import { cn } from '@/lib/utils'

/** The mark that ships with the apps, used until DENDO uploads one. */
export const DEFAULT_LOGO = '/brand/dendo-logo.png'

/**
 * The organisation's logo, wherever it appears (DENDO, 2026-10-16).
 *
 * One component in the Admin Panel, the employee website and the payslip, so
 * uploading a new logo in Settings changes all three at once — which is the
 * whole point of the feature. Three `<img>` tags with three paths would have
 * meant three things to remember.
 *
 * It never renders nothing: while the request is in flight, and when no logo
 * has been uploaded, it shows the bundled mark. A blank space where a logo
 * belongs looks like a broken page, and this sits on the sign-in screen.
 */
/**
 * The logo URL on its own, for somewhere an `<img>` of our choosing is needed.
 *
 * The payslip uses this rather than `<BrandLogo>`: a document that renders the
 * same from its data is far easier to reason about than one that reaches into
 * a store mid-render, and it keeps the payslip testable without one.
 */
export const useBrandLogo = () => useBrandingQuery().data?.logoUrl ?? DEFAULT_LOGO

export const BrandLogo = ({
  className,
  alt = '',
  updateFavicon = false,
}: {
  className?: string
  /** Empty by default: the company name is usually written beside it. */
  alt?: string
  /** Set on the two layouts, so the browser tab follows the logo too. */
  updateFavicon?: boolean
}) => {
  const { data } = useBrandingQuery()
  const source = data?.logoUrl ?? DEFAULT_LOGO

  useEffect(() => {
    if (!updateFavicon) return
    const link = document.querySelector<HTMLLinkElement>("link[rel='icon']")
    if (!link) return
    const previous = link.href
    link.href = source
    // Put it back on unmount, or signing out would leave the tab wearing a
    // logo the next person has not been shown.
    return () => {
      link.href = previous
    }
  }, [source, updateFavicon])

  return (
    <img
      src={source}
      alt={alt}
      className={cn('object-contain', className)}
      // A logo that fails to load should leave the bundled one, not a broken
      // image icon — an upload can be removed from storage underneath us.
      onError={(event) => {
        const image = event.currentTarget
        if (image.src.endsWith(DEFAULT_LOGO)) return
        image.src = DEFAULT_LOGO
      }}
    />
  )
}
