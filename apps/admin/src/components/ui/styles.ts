/**
 * Shared field styling for Input and Select.
 *
 * Kept out of index.tsx so that file exports only components — a module that
 * mixes components and constants breaks fast refresh.
 */
export const fieldStyles =
  'w-full rounded-md border border-input bg-card text-sm text-foreground shadow-xs transition-colors placeholder:text-muted-foreground/70 hover:border-border-strong focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:bg-muted/50 disabled:text-muted-foreground'
