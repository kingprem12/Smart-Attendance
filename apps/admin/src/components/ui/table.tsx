import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button, Spinner } from './index'

export const Table = ({ className, ...props }: HTMLAttributes<HTMLTableElement>) => (
  // Wrapped so wide tables scroll inside their own box rather than pushing the
  // page sideways.
  <div className="w-full overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
    <table className={cn('w-full caption-bottom text-sm', className)} {...props} />
  </div>
)

/**
 * A table with its name, its count, its filters and its pager in one frame
 * (DENDO, 2026-10-27; the admin half of D132).
 *
 * The employee side's Panel and this are the same idea: the thing that names a
 * list, the control that adds to it, the fields that narrow it and the pager
 * that walks it all belong to the list, not to the page around it. A table
 * already draws its own frame, so this supplies the header rather than
 * wrapping the frame in another one — a panel around a table would be a box
 * inside a box.
 *
 * `children` are THead/TBody, exactly as for `Table`.
 */
export const TablePanel = ({
  title, heading, count, action, filters, footer, className, children,
}: {
  /** Names the panel for assistive technology, and is shown unless `heading` is. */
  title: string
  /**
   * Shown in place of the title: for a panel the page already names — a tab
   * row, say — a heading repeating the tab's own label is noise.
   */
  heading?: ReactNode
  /** A chip beside the title. Omitted at zero — "0" is noise. */
  count?: number
  action?: ReactNode
  /** The fields that narrow this table, in a row under its header. */
  filters?: ReactNode
  /** The pager, usually. */
  footer?: ReactNode
  className?: string
  children: ReactNode
}) => (
  <section aria-label={title}>
    <div className="rounded-xl border border-border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
        <div className="flex items-center gap-2">
          {heading ?? <h2 className="text-base font-semibold tracking-[-0.01em]">{title}</h2>}
          {count ? (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
              {count}
            </span>
          ) : null}
        </div>
        {action}
      </div>
      {filters ? (
        <div className="flex flex-wrap items-end gap-3 border-t border-border px-5 py-3">
          {filters}
        </div>
      ) : null}
      <div className="w-full overflow-x-auto">
        <table className={cn('w-full caption-bottom border-t border-border text-sm', className)}>
          {children}
        </table>
      </div>
      {footer ? <div className="border-t border-border px-5 pb-4">{footer}</div> : null}
    </div>
  </section>
)

export const THead = ({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) => (
  <thead className={cn('border-b border-border bg-muted/60', className)} {...props} />
)

export const TBody = (props: HTMLAttributes<HTMLTableSectionElement>) => <tbody {...props} />

export const TR = ({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) => (
  <tr
    className={cn(
      'border-b border-border transition-colors last:border-0 hover:bg-accent/40',
      className,
    )}
    {...props}
  />
)

export const TH = ({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) => (
  <th
    className={cn(
      'h-11 whitespace-nowrap px-4 text-left align-middle text-2xs font-semibold uppercase tracking-wider text-muted-foreground',
      className,
    )}
    {...props}
  />
)

export const TD = ({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) => (
  <td className={cn('px-4 py-3 align-middle', className)} {...props} />
)

export const Pagination = ({
  page, pageSize, total, totalPages, onPage,
}: {
  page: number; pageSize: number; total: number; totalPages: number
  onPage: (page: number) => void
}) => {
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1
  const last = Math.min(page * pageSize, total)

  return (
    <div className="flex flex-col gap-3 pt-4 text-sm sm:flex-row sm:items-center sm:justify-between">
      <p className="text-muted-foreground">
        {total === 0 ? (
          'No results'
        ) : (
          <>
            Showing <span className="font-medium text-foreground">{first}–{last}</span> of {total}
          </>
        )}
      </p>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="h-4 w-4" />
          Previous
        </Button>
        <span className="px-1 text-xs text-muted-foreground">
          Page {page} of {Math.max(totalPages, 1)}
        </span>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
          Next
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  )
}

/** Renders the right state for a list without each page repeating the logic. */
export const TableState = ({
  isLoading, isError, isEmpty, colSpan, emptyTitle, emptyDescription, onRetry, children,
}: {
  isLoading: boolean; isError: boolean; isEmpty: boolean; colSpan: number
  emptyTitle: string; emptyDescription?: string; onRetry?: () => void; children: ReactNode
}) => {
  if (isLoading) {
    return (
      <TR className="hover:bg-transparent">
        <TD colSpan={colSpan} className="py-8 text-center text-muted-foreground">
          <span className="inline-flex items-center gap-2">
            <Spinner />
            Loading…
          </span>
        </TD>
      </TR>
    )
  }
  if (isError) {
    return (
      <TR className="hover:bg-transparent">
        <TD colSpan={colSpan} className="py-10 text-center">
          <p className="text-sm font-medium text-destructive">Could not load this list.</p>
          {onRetry ? (
            <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
              Try again
            </Button>
          ) : null}
        </TD>
      </TR>
    )
  }
  if (isEmpty) {
    return (
      <TR className="hover:bg-transparent">
        <TD colSpan={colSpan} className="py-8 text-center">
          <p className="text-sm font-medium">{emptyTitle}</p>
          {emptyDescription ? (
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{emptyDescription}</p>
          ) : null}
        </TD>
      </TR>
    )
  }
  return <>{children}</>
}
