import { cva, type VariantProps } from 'class-variance-authority'
import type {
  ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, LabelHTMLAttributes, ReactNode,
} from 'react'
import { cn } from '@/lib/utils'
import { fieldStyles } from './styles'

/**
 * Minimal shadcn/ui-style primitives.
 *
 * Written by hand rather than pulled through the shadcn CLI: the CLI is
 * interactive and copies far more than this panel needs. These follow the same
 * conventions (variant props via cva, semantic colour tokens), so the CLI's
 * components can be dropped in later without a rewrite.
 */

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-sm font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50 active:scale-[0.985] [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground shadow-xs hover:bg-primary-hover hover:shadow-sm',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/70',
        outline: 'border border-input bg-card text-foreground shadow-xs hover:border-border-strong hover:bg-accent',
        ghost: 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
        destructive: 'bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/90 hover:shadow-sm',
      },
      size: { default: 'h-9 px-3.5 py-2', sm: 'h-8 px-3 text-xs', lg: 'h-10 px-6', icon: 'h-9 w-9' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = ({ className, variant, size, ...props }: ButtonProps) => (
  <button className={cn(buttonVariants({ variant, size }), className)} {...props} />
)

export const Input = ({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) => (
  <input
    className={cn(fieldStyles, 'flex h-9 px-3 py-1 file:border-0 file:bg-transparent file:text-sm file:font-medium', className)}
    {...props}
  />
)

export const Label = ({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) => (
  <label className={cn('text-sm font-medium leading-none text-foreground', className)} {...props} />
)

export const Card = ({ className, ...props }: HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn('rounded-xl border border-border bg-card text-card-foreground shadow-sm', className)}
    {...props}
  />
)

export const CardHeader = ({ className, ...props }: HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col space-y-1.5 p-5 sm:p-6', className)} {...props} />
)

export const CardTitle = ({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) => (
  <h3 className={cn('font-semibold leading-none tracking-[-0.01em]', className)} {...props} />
)

export const CardDescription = ({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) => (
  <p className={cn('text-sm leading-relaxed text-muted-foreground', className)} {...props} />
)

/**
 * The top padding is dropped only when something precedes this — i.e. when the
 * card has a CardHeader, which already supplies it. It used to be a flat
 * `pt-0`, which was right for a header card and wrong for every card without
 * one: the first line of text sat 1px off the top border. Because the `pt-0`
 * was also written at `sm:`, a `p-6` passed in by a caller silently lost to it
 * above 640px, so the usual fix at the usage site did not work either.
 */
export const CardContent = ({ className, ...props }: HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('p-5 sm:p-6 [&:not(:first-child)]:pt-0', className)} {...props} />
)

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium leading-5 transition-colors',
  {
    variants: {
      variant: {
        // Tinted rather than solid: a table of solid pills fights the data.
        default: 'border-primary/20 bg-primary-subtle text-primary',
        secondary: 'border-border bg-secondary text-secondary-foreground',
        outline: 'border-border bg-transparent text-muted-foreground',
        success: 'border-success/25 bg-success/10 text-success',
        warning: 'border-warning/30 bg-warning/12 text-warning',
        destructive: 'border-destructive/25 bg-destructive/10 text-destructive',
      },
    },
    defaultVariants: { variant: 'default' },
  },
)

export const Badge = ({
  className, variant, ...props
}: HTMLAttributes<HTMLDivElement> & VariantProps<typeof badgeVariants>) => (
  <div className={cn(badgeVariants({ variant }), className)} {...props} />
)

/**
 * Every list screen needs loading, empty, and error states (PRD §102), so they
 * are primitives rather than something each page reinvents.
 */
export const Spinner = ({ className }: { className?: string }) => (
  <div
    className={cn('h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent text-primary', className)}
    role="status"
    aria-label="Loading"
  />
)

/**
 * `py-8` rather than `py-14`: at 56px top and bottom this stood 157px tall to
 * say two short lines, so an empty list took more room on screen than a list
 * with rows in it. An empty state should be quiet.
 */
export const EmptyState = ({ title, description }: { title: string; description?: string }) => (
  <div className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border bg-card/50 px-6 py-8 text-center">
    <p className="text-sm font-medium">{title}</p>
    {description ? (
      <p className="max-w-sm text-sm text-muted-foreground">{description}</p>
    ) : null}
  </div>
)

export const ErrorState = ({ message, onRetry }: { message: string; onRetry?: () => void }) => (
  <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-destructive/25 bg-destructive/[0.04] px-6 py-10 text-center">
    <p className="text-sm font-medium text-destructive">{message}</p>
    {onRetry ? (
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    ) : null}
  </div>
)

export const PageHeader = ({
  title, description, action,
}: { title: string; description?: string; action?: ReactNode }) => (
  <div className="flex flex-col gap-3 pb-6 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
    <div className="min-w-0">
      <h1 className="text-[1.5rem] font-semibold tracking-[-0.02em]">{title}</h1>
      {description ? (
        <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted-foreground">{description}</p>
      ) : null}
    </div>
    {action ? <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div> : null}
  </div>
)
