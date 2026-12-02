/**
 * Prints a payslip in a real Chrome and checks what comes out.
 *
 * The payslip PDF has been wrong twice, and nothing in the suite could see it:
 * first it printed halfway down the page (positioned against the dialog rather
 * than the page), then it printed completely blank (the attendance report's
 * `body * { visibility: hidden }` was still in force and the rewrite forgot to
 * undo it). Both were found by Raj saving a PDF.
 *
 * jsdom has no layout and no print, so a unit test cannot answer "is anything
 * on the page". This drives the real button in the real browser and asserts
 * the payslip is visible, starts at the top, and lands on one sheet.
 *
 * Needs the preview server and the API running, and signs in as the seeded
 * accounts:
 *
 *   cd apps/admin && npm run build && npm run preview
 *   node scripts/verify-payslip-print.mjs
 */
import puppeteer from 'puppeteer-core'

const CHROME = process.env.CHROME_PATH
  ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const BASE = process.env.PREVIEW_URL ?? 'http://localhost:4173'
const PASSWORD = process.env.SEED_PASSWORD ?? 'DendoDev@123'

const CASES = [
  { name: 'employee website', email: 'priya@dendo.local', path: '/my/payslips', open: 'View payslip' },
  { name: 'admin panel', email: 'hr@dendo.local', path: '/payroll', open: 'View', month: '2026-09' },
]

let failures = 0
const check = (name, ok, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? '✔' : '✘'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new', args: ['--no-sandbox'],
})

for (const testCase of CASES) {
  // Its own context per case: tokens live in browser storage, so a shared one
  // would arrive at /login already signed in as the previous case.
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  // The print dialog is the one thing that cannot run headless; everything
  // printPayslip does before calling it is what we are checking.
  await page.evaluateOnNewDocument(() => { window.print = () => { window.__printed = true } })

  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' })
  await page.type('#email', testCase.email)
  await page.type('#password', PASSWORD)
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle2' }).catch(() => {}),
    page.click('button[type="submit"]'),
  ])
  await page.goto(BASE + testCase.path, { waitUntil: 'networkidle2' })
  await new Promise((resolve) => setTimeout(resolve, 500))

  if (testCase.month) {
    // The list opens on the current month; point it at one that has payslips.
    await page.evaluate((month) => {
      const field = document.querySelector('#payslip-month')
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype, 'value',
      ).set
      setter.call(field, month)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }, testCase.month)
    await new Promise((resolve) => setTimeout(resolve, 900))
  }

  const clickByText = async (text) => {
    for (const handle of await page.$$('button')) {
      const label = await page.evaluate((el) => el.textContent, handle)
      if (label?.includes(text)) { await handle.click(); return true }
    }
    return false
  }

  const opened = await clickByText(testCase.open)
  check(`${testCase.name}: a payslip opens`, opened)
  if (!opened) { await page.close(); continue }

  await new Promise((resolve) => setTimeout(resolve, 400))
  check(`${testCase.name}: Download is offered`, await clickByText('Download or print'))

  await page.emulateMediaType('print')
  const report = await page.evaluate(() => {
    const node = document.getElementById('payslip-document')
    if (!node) return { missing: true }
    const style = getComputedStyle(node)
    const rect = node.getBoundingClientRect()
    const hidden = []
    for (let el = node; el && el !== document.documentElement; el = el.parentElement) {
      const computed = getComputedStyle(el)
      if (computed.display === 'none' || computed.visibility === 'hidden') {
        hidden.push(el.tagName.toLowerCase() + (el.id ? `#${el.id}` : ''))
      }
    }
    return {
      visible: style.visibility === 'visible' && style.display !== 'none',
      top: Math.round(rect.top),
      height: Math.round(rect.height),
      text: node.innerText.replace(/\s+/g, ' ').trim(),
      hidden,
    }
  })

  check(`${testCase.name}: the payslip is visible when printing`, report.visible === true,
    report.hidden?.length ? `hidden by ${report.hidden.join(', ')}` : '')
  // The first bug: it printed from the middle of the sheet downwards.
  check(`${testCase.name}: it starts at the top of the sheet`, report.top <= 2, `top=${report.top}px`)
  // The second bug: a sheet with nothing on it.
  // Matched case-insensitively: innerText reflects CSS, and the headings are
  // uppercased by the stylesheet rather than in the markup.
  const words = (report.text ?? '').toLowerCase()
  check(`${testCase.name}: it carries the payslip's own words`,
    words.includes('payslip') && words.includes('net pay') && words.includes('total earnings'),
    `${report.text?.length ?? 0} characters`)

  const pdf = await page.pdf({
    format: 'A4', printBackground: true,
    margin: { top: '14mm', bottom: '14mm', left: '14mm', right: '14mm' },
  })
  const pages = [...Buffer.from(pdf).toString('latin1').matchAll(/\/Type\s*\/Page[^s]/g)].length
  check(`${testCase.name}: it fits on one sheet`, pages === 1, `${pages} page(s)`)
  // A blank A4 is about a kilobyte; one with a logo and a table is far more.
  check(`${testCase.name}: the sheet is not blank`, pdf.length > 20_000, `${pdf.length} bytes`)

  await page.close()
  await context.close()
}

await browser.close()
console.log(failures === 0 ? '\n✔ payslip printing verified' : `\n✘ ${failures} check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
