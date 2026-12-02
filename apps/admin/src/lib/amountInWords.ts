/** `12,000.00` → `Twelve thousand rupees only`, as a payslip conventionally states it. */
const ONES = [
  '', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
  'eighteen', 'nineteen',
]
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

const underHundred = (n: number): string =>
  n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ''}`

const underThousand = (n: number): string =>
  n < 100
    ? underHundred(n)
    : `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${underHundred(n % 100)}` : ''}`

/** Indian grouping: crore, lakh, thousand, then the remainder. */
const inWords = (whole: number): string => {
  if (whole === 0) return 'zero'
  const parts: string[] = []
  const crore = Math.floor(whole / 10_000_000)
  const lakh = Math.floor((whole % 10_000_000) / 100_000)
  const thousand = Math.floor((whole % 100_000) / 1000)
  const rest = whole % 1000
  if (crore) parts.push(`${underThousand(crore)} crore`)
  if (lakh) parts.push(`${underThousand(lakh)} lakh`)
  if (thousand) parts.push(`${underThousand(thousand)} thousand`)
  if (rest) parts.push(underThousand(rest))
  return parts.join(' ')
}

export const amountInWords = (amount: number) => {
  const whole = Math.floor(Math.abs(amount))
  const paise = Math.round((Math.abs(amount) - whole) * 100)
  const rupees = `${inWords(whole)} rupee${whole === 1 ? '' : 's'}`
  const text = paise ? `${rupees} and ${inWords(paise)} paise` : rupees
  return `${text.charAt(0).toUpperCase()}${text.slice(1)} only`
}
