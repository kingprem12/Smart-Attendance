/**
 * Design tokens.
 *
 * The palette is sampled from the Dendo People mark rather than picked to
 * resemble it, so the icon and the app are the same blue. Plain objects rather
 * than NativeWind classes: fewer moving parts while the app is small.
 */
export const theme = {
  colors: {
    // Neutrals carry a faint blue cast so they sit under the brand rather than
    // beside it — a pure grey next to these blues reads as dirty.
    background: '#f4f7fb',
    card: '#ffffff',
    foreground: '#0f1f33',
    muted: '#5b7089',
    subtle: '#8497ac',
    border: '#dde5ef',

    /**
     * Sampled from the Dendo People mark, so the app and the icon are the same
     * blue rather than two blues that nearly match.
     */
    primary: '#2a5fa4',
    primaryDark: '#1f4a86',
    primaryLight: '#eaf1f9',
    primaryForeground: '#ffffff',

    /** The lit face of the peak — used for positive figures and progress. */
    accent: '#4ba88c',
    accentLight: '#e6f4ee',

    success: '#2f8f6b',
    successBg: '#e3f3ec',
    warning: '#a86a1a',
    warningBg: '#fbf0dd',
    danger: '#c8473f',
    dangerBg: '#fbe9e8',
  },

  /**
   * A type scale rather than ad-hoc sizes. Screens previously mixed 15, 16 and
   * 18px for the same kind of text, which reads as slightly broken without
   * being obviously wrong.
   */
  text: {
    /** A headline statistic — the balance, a stat card's number. */
    figure: { fontSize: 32, fontWeight: '700' as const, letterSpacing: -0.8 },
    display: { fontSize: 24, fontWeight: '700' as const, letterSpacing: -0.5 },
    title: { fontSize: 22, fontWeight: '700' as const, letterSpacing: -0.3 },
    heading: { fontSize: 17, fontWeight: '600' as const, letterSpacing: -0.1 },
    body: { fontSize: 15, fontWeight: '400' as const },
    /** Body weight, used for a value the eye should land on in a row. */
    bodyStrong: { fontSize: 15, fontWeight: '600' as const },
    label: { fontSize: 13, fontWeight: '600' as const },
    caption: { fontSize: 12, fontWeight: '400' as const },
  },

  spacing: (n: number) => n * 4,
  radius: { sm: 8, md: 12, lg: 18, pill: 999 },

  /** One shadow, used consistently — mixed elevations look accidental. */
  shadow: {
    card: {
      shadowColor: '#0f1f33',
      shadowOpacity: 0.06,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 2 },
      elevation: 2,
    },
  },
} as const

export const formatTime = (value: string | Date | null | undefined) => {
  if (!value) return '—'
  const text = new Intl.DateTimeFormat('en-IN', {
    hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata',
  }).format(new Date(value))
  // en-IN yields "04:39 pm", while shift times elsewhere read "9:00 AM". Two
  // spellings of the same thing on one screen reads as unfinished, so the
  // meridiem is upper-cased and the padding zero dropped to match.
  return text.replace(/^0/, '').replace(/\s*([ap])\.?m\.?$/i, (_, half: string) => ` ${half.toUpperCase()}M`)
}

/**
 * A clock time that carries no date.
 *
 * Postgres `time` columns — permission start/end — arrive from Prisma as an
 * epoch-dated ISO string like `1970-01-01T14:00:00.000Z`. The date part is
 * meaningless padding and the time is already the literal stored value, so it
 * is read straight out of the UTC string. Formatting it in a timezone would
 * shift 14:00 to 19:30 and invent a change nobody made.
 */
export const formatClockTime = (value: string | null | undefined) => {
  if (!value) return '—'
  const text = value.includes('T') ? value.slice(11, 16) : value.slice(0, 5)
  return /^\d{2}:\d{2}$/.test(text) ? text : '—'
}

export const formatDate = (value: string | Date | null | undefined) => {
  if (!value) return '—'
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
  }).format(new Date(value))
}
