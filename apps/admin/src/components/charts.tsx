import { useId, useMemo, useState } from 'react'
import { cn } from '@/lib/utils'

/**
 * Charts, drawn as plain SVG.
 *
 * No chart library: the panel has none, and what the dashboard needs is a
 * stacked bar and a few proportion bars. Hand-drawn SVG keeps the bundle as it
 * is and inherits the panel's own type and colour tokens.
 *
 * COLOUR. The series palette below was validated with the six checks —
 * lightness band, chroma floor, colourblind separation, normal-vision floor,
 * and contrast against the card surface — and passes all of them across every
 * pair, not just adjacent ones. Do not substitute a colour here by eye: the
 * amber/red pair in particular sits close enough that an untested swap fails
 * deuteranopia separation.
 *
 * The deuteranope/tritanope margin on one pair sits in the band that is only
 * safe WITH a secondary encoding, so identity is never carried by colour alone:
 * every series appears in the legend with its total spelled out, the tooltip
 * names each series, a table view of the same numbers is one click away, and
 * stacked segments are separated by a 2px surface gap.
 *
 * DARK MODE. `index.css` defines a `.dark` token block, but nothing applies the
 * class yet, so the panel renders light. Re-validated against the dark card
 * surface anyway: every check still passes EXCEPT contrast, where Absent
 * (#be123c) falls to 2.77:1. That is a warning, not a failure, and the relief
 * it requires — visible labels and a table view — is already present. If `.dark`
 * is ever switched on, lighten Absent one step and re-run the validator rather
 * than assuming these carry over.
 *
 * Everything that is NOT data — grid, axis text, gaps — uses the panel's own
 * tokens, so the chart follows the theme instead of pinning its own greys
 * beside it.
 */

export const SERIES = {
  present: { key: 'present', label: 'Present', color: '#2563eb' },
  wfh: { key: 'wfh', label: 'Work from home', color: '#0d9488' },
  leave: { key: 'leave', label: 'Leave', color: '#d97706' },
  absent: { key: 'absent', label: 'Absent', color: '#be123c' },
} as const

export type SeriesKey = keyof typeof SERIES

/**
 * Stacking order, bottom to top, and the order hues are assigned in.
 *
 * Module-level so it is one fixed array rather than a new one per render, and
 * because categorical hues are assigned in a FIXED order and never cycled: a
 * day with no absences must not repaint the series above it.
 */
const ORDER: SeriesKey[] = ['present', 'wfh', 'leave', 'absent']

const GRID = 'hsl(var(--border))'
const AXIS_TEXT = 'hsl(var(--muted-foreground))'

export interface TrendDay {
  date: string
  isWorkingDay: boolean
  present: number
  wfh: number
  leave: number
  absent: number
  halfDay: number
  incomplete: number
  late: number
}

/** A "nice" axis maximum, so gridlines land on round numbers. */
const niceMax = (value: number) => {
  if (value <= 0) return 4
  const magnitude = 10 ** Math.floor(Math.log10(value))
  const steps = [1, 2, 2.5, 5, 10]
  for (const step of steps) {
    const candidate = step * magnitude
    if (candidate >= value) return candidate
  }
  return 10 * magnitude
}

const dayOf = (iso: string) => Number(iso.slice(8, 10))

// --------------------------------------------------- monthly attendance ----

/**
 * Daily attendance for a month, stacked by outcome.
 *
 * Non-working days keep their slot and are shaded rather than dropped. A gap
 * would read as missing data when in fact nobody was expected in.
 */
export const MonthlyAttendanceChart = ({
  days,
  totals,
  className,
}: {
  days: TrendDay[]
  totals: Record<SeriesKey, number>
  className?: string
}) => {
  const [hover, setHover] = useState<number | null>(null)
  const [showTable, setShowTable] = useState(false)
  const titleId = useId()

  const W = 720
  const H = 210
  const PAD = { top: 10, right: 8, bottom: 22, left: 30 }
  const plotW = W - PAD.left - PAD.right
  const plotH = H - PAD.top - PAD.bottom

  const max = useMemo(
    () => niceMax(Math.max(...days.map((d) => ORDER.reduce((t, k) => t + d[k], 0)), 1)),
    [days],
  )

  if (days.length === 0) {
    return <p className="py-10 text-center text-sm text-muted-foreground">No data for this month.</p>
  }

  const slot = plotW / days.length
  const barW = Math.min(14, Math.max(4, slot - 6))
  const y = (value: number) => PAD.top + plotH - (value / max) * plotH
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f))

  const hovered = hover === null ? null : days[hover]

  return (
    <div className={cn('relative', className)}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-labelledby={titleId}
        onMouseLeave={() => setHover(null)}
      >
        <title id={titleId}>
          Daily attendance for the month, stacked by present, work from home, leave, and absent.
        </title>

        {/* Recessive grid — present for reading values, never competing with the marks. */}
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} stroke={GRID} strokeWidth={1} />
            <text x={PAD.left - 6} y={y(tick) + 3} textAnchor="end" fontSize={9} fill={AXIS_TEXT}>
              {tick}
            </text>
          </g>
        ))}

        {days.map((day, index) => {
          const x = PAD.left + index * slot + (slot - barW) / 2
          let cursor = 0

          return (
            <g key={day.date}>
              {/* Non-working days are shaded, not omitted. */}
              {!day.isWorkingDay ? (
                <rect
                  x={PAD.left + index * slot}
                  y={PAD.top}
                  width={slot}
                  height={plotH}
                  fill={GRID}
                  opacity={0.35}
                />
              ) : null}

              {ORDER.map((key) => {
                const value = day[key]
                if (value === 0) return null
                const height = (value / max) * plotH
                const top = y(cursor + value)
                cursor += value
                const isTop = cursor === ORDER.reduce((t, k) => t + day[k], 0)
                return (
                  <rect
                    key={key}
                    x={x}
                    y={top}
                    width={barW}
                    /* 2px of surface between stacked segments, so adjacent
                       fills are separated by shape as well as by hue. */
                    height={Math.max(1, height - 2)}
                    fill={SERIES[key].color}
                    /* Rounded only at the data end, anchored to the baseline. */
                    rx={isTop ? 3 : 0}
                  />
                )
              })}

              {/* Hit target spans the whole slot, so hovering never requires
                  landing on a 14px bar. */}
              <rect
                x={PAD.left + index * slot}
                y={PAD.top}
                width={slot}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHover(index)}
              />
              {hover === index ? (
                <rect
                  x={PAD.left + index * slot}
                  y={PAD.top}
                  width={slot}
                  height={plotH}
                  fill={AXIS_TEXT}
                  opacity={0.08}
                  pointerEvents="none"
                />
              ) : null}

              {/* Every fifth day, plus the first and last, keeps the axis readable. */}
              {index === 0 || index === days.length - 1 || dayOf(day.date) % 5 === 0 ? (
                <text
                  x={PAD.left + index * slot + slot / 2}
                  y={H - 6}
                  textAnchor="middle"
                  fontSize={9}
                  fill={AXIS_TEXT}
                >
                  {dayOf(day.date)}
                </text>
              ) : null}
            </g>
          )
        })}
      </svg>

      {hovered ? (
        <div
          className="pointer-events-none absolute top-2 z-10 w-44 rounded-md border bg-card p-2 shadow-md"
          style={{
            // The SVG scales linearly, so a viewBox fraction is also a
            // container fraction — no measurement needed.
            left: `calc(${((PAD.left + (hover! + 0.5) * slot) / W) * 100}% - 88px)`,
          }}
        >
          <p className="mb-1 text-xs font-medium">
            {hovered.date}
            {!hovered.isWorkingDay ? (
              <span className="ml-1 font-normal text-muted-foreground">· non-working</span>
            ) : null}
          </p>
          {ORDER.map((key) => (
            <div key={key} className="flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span
                  className="inline-block h-2 w-2 rounded-sm"
                  style={{ backgroundColor: SERIES[key].color }}
                />
                {SERIES[key].label}
              </span>
              <span className="font-medium">{hovered[key]}</span>
            </div>
          ))}
          {hovered.late > 0 ? (
            <p className="mt-1 border-t pt-1 text-[11px] text-muted-foreground">
              {hovered.late} late check-in(s)
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Legend carries each series' monthly total, so identity and magnitude
          are both readable without relying on colour. */}
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        {ORDER.map((key) => (
          <span key={key} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: SERIES[key].color }}
            />
            {SERIES[key].label}
            <span className="font-medium text-foreground">{totals[key]}</span>
          </span>
        ))}
        <button
          type="button"
          className="ml-auto text-xs text-muted-foreground underline-offset-2 hover:underline"
          onClick={() => setShowTable((open) => !open)}
        >
          {showTable ? 'Hide table' : 'View as table'}
        </button>
      </div>

      {showTable ? (
        <div className="mt-3 max-h-64 overflow-auto rounded-md border">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-muted/50">
              <tr>
                <th className="px-2 py-1.5 text-left font-medium">Date</th>
                {ORDER.map((key) => (
                  <th key={key} className="px-2 py-1.5 text-right font-medium">
                    {SERIES[key].label}
                  </th>
                ))}
                <th className="px-2 py-1.5 text-right font-medium">Late</th>
              </tr>
            </thead>
            <tbody>
              {days.map((day) => (
                <tr key={day.date} className={cn('border-t', !day.isWorkingDay && 'text-muted-foreground')}>
                  <td className="px-2 py-1">
                    {day.date}
                    {!day.isWorkingDay ? ' ·' : ''}
                  </td>
                  {ORDER.map((key) => (
                    <td key={key} className="px-2 py-1 text-right">
                      {day[key]}
                    </td>
                  ))}
                  <td className="px-2 py-1 text-right">{day.late}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  )
}

// --------------------------------------------------------- proportion bar ---

/**
 * A labelled horizontal bar per category.
 *
 * For a handful of categories this beats a pie or donut: the values sit on a
 * common baseline, so they can actually be compared, and every bar is directly
 * labelled with its own number.
 */
export const BarRows = ({
  rows,
  emptyMessage = 'Nothing recorded yet.',
}: {
  rows: { label: string; value: number; color: string; hint?: string }[]
  emptyMessage?: string
}) => {
  const max = Math.max(...rows.map((r) => r.value), 1)
  const total = rows.reduce((sum, r) => sum + r.value, 0)

  if (total === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">{emptyMessage}</p>
  }

  return (
    <div className="space-y-2.5">
      {rows.map((row) => (
        <div key={row.label}>
          <div className="mb-1 flex items-baseline justify-between text-xs">
            <span className="text-muted-foreground">{row.label}</span>
            <span className="font-medium">
              {row.value}
              {row.hint ? <span className="ml-1 font-normal text-muted-foreground">{row.hint}</span> : null}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full"
              style={{ width: `${(row.value / max) * 100}%`, backgroundColor: row.color }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}
