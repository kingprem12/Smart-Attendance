import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Card, CardContent } from '@/components/ui'

/**
 * The employee website's list pattern (DENDO, 2026-10-27).
 *
 * Every employee screen was the same shape: a page heading, a button floating
 * at the far right, and a loose stack of cards below it with nothing tying the
 * stack together. Each card drew its own border, so a list of ten rows drew
 * ten boxes and the page read as a pile rather than a list.
 *
 * A panel is one framed thing: a header that names the list, says how many
 * are in it, and holds the button that adds to it, over rows separated by a
 * line rather than by a gap. Extracted from the Leave page, which is where the
 * pattern was settled.
 */
export const Panel = ({ title, count, action, footer, children }: {
  title: string
  /** Shown as a chip beside the title. Omitted when zero — "0" is noise. */
  count?: number
  action?: ReactNode
  /** Pagination, usually: it belongs to the list, so it sits in the frame. */
  footer?: ReactNode
  children: ReactNode
}) => (
  <section aria-label={title}>
    <Card>
      {/* Both breakpoints: tailwind-merge resolves each breakpoint group on
          its own, so a bare `p-0` keeps CardContent's own `sm:p-6` above
          640px and the panel comes back padded. */}
      <CardContent className="p-0 sm:p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-4">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold tracking-[-0.01em]">{title}</h2>
            {count ? (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
                {count}
              </span>
            ) : null}
          </div>
          {action}
        </div>
        <div className="divide-y divide-border px-5">{children}</div>
        {footer ? <div className="border-t border-border px-5 pb-4">{footer}</div> : null}
      </CardContent>
    </Card>
  </section>
)

/**
 * A row's left-edge colour, from the badge variant the row already uses.
 *
 * The colour never carries meaning on its own — the badge beside it says the
 * same thing in words, which is what matters for anyone who cannot tell amber
 * from green. It is there so the state of a list is readable before any of it
 * is read.
 */
export const ACCENT = {
  default: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  destructive: 'bg-destructive',
  secondary: 'bg-border',
  outline: 'bg-border',
} as const

export type AccentVariant = keyof typeof ACCENT

/**
 * One row in a panel, with an optional state colour down its left edge.
 *
 * `data-panel-row` is the handle a test scopes to. Rows used to be Cards, so
 * tests found one with `closest('div.rounded-xl')`; inside a panel that
 * selector now reaches the panel itself and matches every row in it.
 */
export const PanelRow = ({ accent, className, children }: {
  accent?: AccentVariant
  className?: string
  children: ReactNode
}) => (
  <div data-panel-row="" className={cn('relative py-4', accent ? 'pl-4 pr-1' : '', className)}>
    {accent ? (
      <span
        className={cn('absolute bottom-4 left-0 top-4 w-[3px] rounded-full', ACCENT[accent])}
        aria-hidden
      />
    ) : null}
    {children}
  </div>
)

/**
 * An empty panel.
 *
 * Quiet and short on purpose: the shared EmptyState is a dashed box 157px
 * tall, which inside a panel that already has a frame and a heading is a box
 * inside a box saying nothing twice.
 */
export const Nothing = ({ title, hint }: { title: string; hint?: string }) => (
  <div className="py-6 text-center">
    <p className="text-sm text-muted-foreground">{title}</p>
    {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
  </div>
)
