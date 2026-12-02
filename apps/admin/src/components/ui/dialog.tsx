import { type ReactNode, useEffect } from 'react'
import { X } from 'lucide-react'
import { Button } from './index'
import { fieldStyles } from './styles'
import { cn } from '@/lib/utils'

/**
 * Minimal modal. No focus trap or portal library yet — deliberately small, and
 * the one place to improve accessibility rather than a pattern copied into
 * every screen.
 */
/**
 * How wide the sheet may grow.
 *
 * Most dialogs ask for one or two fields and read better narrow. A few carry
 * a table — the payslip breakdown, the payslip itself — and were being
 * squeezed into a column half their natural width (Raj, 2026-10-20).
 */
const DIALOG_WIDTH = {
  default: 'max-w-lg',
  wide: 'max-w-3xl',
  wider: 'max-w-5xl',
} as const

export const Dialog = ({
  open, onClose, title, description, size = 'default', children,
}: {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  size?: keyof typeof DIALOG_WIDTH
  children: ReactNode
}) => {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    // Stop the page behind scrolling while the dialog is open.
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
      <div className="absolute inset-0 animate-fade-in bg-slate-950/50 backdrop-blur-[2px]" onClick={onClose} aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          'relative z-10 max-h-[92vh] w-full animate-scale-in overflow-y-auto border border-border bg-card shadow-modal',
          DIALOG_WIDTH[size],
          // Full-width sheet on a phone, centred card from sm up.
          'rounded-t-xl sm:rounded-xl',
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="text-base font-semibold tracking-[-0.01em]">{title}</h2>
            {description ? (
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{description}</p>
            ) : null}
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="p-5 sm:p-6">{children}</div>
      </div>
    </div>
  )
}

export const Select = ({
  className, children, ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) => (
  <select
    // The platform arrow is replaced so a Select matches an Input at every size.
    className={cn(
      fieldStyles,
      'flex h-9 cursor-pointer appearance-none bg-[length:1.05rem] bg-[right_0.5rem_center] bg-no-repeat py-1 pl-3 pr-8',
      "bg-[url(\"data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")]",
      className,
    )}
    {...props}
  >
    {children}
  </select>
)

/**
 * Field-level errors from the API's `errors` array, plus the top-level message.
 * The backend returns both; showing only one loses information the user needs.
 */
export const FormError = ({
  message, fields,
}: { message?: string | null; fields?: { field: string; message: string }[] }) => {
  if (!message && !fields?.length) return null
  return (
    <div
      role="alert"
      className="animate-fade-in rounded-lg border border-destructive/25 bg-destructive/[0.06] p-3 text-sm"
    >
      {message ? <p className="font-medium text-destructive">{message}</p> : null}
      {fields?.length ? (
        <ul className="mt-1 list-inside list-disc text-destructive/90">
          {fields.map((f) => (
            <li key={f.field}>
              <span className="font-medium">{f.field}</span>: {f.message}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
