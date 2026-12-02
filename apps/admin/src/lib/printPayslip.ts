/**
 * Prints the open payslip on its own sheet (DENDO, 2026-10-15; fixed 16-10).
 *
 * "Download" on a payslip is the browser's own print-to-PDF. That keeps one
 * copy of the layout: what the employee saves is the markup they were looking
 * at, so a change to the payslip can never reach the screen without reaching
 * the document.
 *
 * The first version positioned the sheet with `position: absolute; top: 0`,
 * which is measured from the nearest positioned ancestor — the dialog, not the
 * page. The payslip printed halfway down an otherwise blank sheet (Raj,
 * 2026-10-16).
 *
 * The fix does not reposition anything. It walks from the payslip up to
 * `<body>`, marks that chain, and hides only the SIBLINGS at each level. The
 * payslip then sits in normal flow at the top of the page, and nothing inside
 * it is touched — so its own layout prints exactly as designed, which a
 * blanket `display: none` with a `revert` would have destroyed.
 *
 * The rules are injected for the duration of the print rather than kept in
 * `index.css`, because the existing print block sets A4 landscape for the
 * attendance reports and `@page` cannot be scoped to a selector.
 */
const STYLE_ID = 'payslip-print-rules'
const BODY_CLASS = 'payslip-printing'
const CHAIN_CLASS = 'payslip-print-chain'

const RULES = `
@page { size: A4 portrait; margin: 14mm; }

/* index.css hides EVERYTHING when printing - "body * { visibility: hidden }" -
   so the attendance report can show itself alone. That rule is still in force
   here, and it prints a blank sheet: the first version of this file happened to
   undo it, and the rewrite did not. Raj got an empty page (2026-10-16). */
body.${BODY_CLASS} .${CHAIN_CLASS},
body.${BODY_CLASS} #payslip-document,
body.${BODY_CLASS} #payslip-document * {
  visibility: visible !important;
}

/* Hide what is beside the payslip at every level, never what is inside it. */
body.${BODY_CLASS} > *:not(.${CHAIN_CLASS}) { display: none !important; }
body.${BODY_CLASS} .${CHAIN_CLASS} > *:not(.${CHAIN_CLASS}):not(#payslip-document) {
  display: none !important;
}

/* Flatten the dialog the payslip is sitting in: its scroll cap would cut the
   sheet off halfway, and its own box would print as a stray frame. */
body.${BODY_CLASS} .${CHAIN_CLASS} {
  display: block !important;
  position: static !important;
  overflow: visible !important;
  max-height: none !important;
  max-width: none !important;
  width: auto !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  background: #fff !important;
  transform: none !important;
  animation: none !important;
  backdrop-filter: none !important;
}

body.${BODY_CLASS} { background: #fff !important; }
#payslip-document { break-inside: auto; }
/* A row of the breakdown should not be split across two sheets. */
#payslip-document tr { break-inside: avoid; }
`

let marked: HTMLElement[] = []

const mark = () => {
  const node = document.getElementById('payslip-document')
  if (!node) return false
  marked = []
  let element: HTMLElement | null = node.parentElement
  while (element && element !== document.body) {
    element.classList.add(CHAIN_CLASS)
    marked.push(element)
    element = element.parentElement
  }
  document.body.classList.add(BODY_CLASS)
  return true
}

const unmark = () => {
  marked.forEach((element) => element.classList.remove(CHAIN_CLASS))
  marked = []
  document.body.classList.remove(BODY_CLASS)
}

export const printPayslip = () => {
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style')
    style.id = STYLE_ID
    style.media = 'print'
    style.textContent = RULES
    document.head.append(style)
  }
  if (!mark()) return

  // Unmark once the print dialog is done with the page. `afterprint` covers
  // both printing and cancelling; the timeout is the fallback for browsers
  // that do not fire it, so the panel can never be left in printing state.
  const done = () => {
    window.removeEventListener('afterprint', done)
    unmark()
  }
  window.addEventListener('afterprint', done)
  window.setTimeout(done, 1000)

  window.print()
}

export const clearPayslipPrintRules = () => {
  unmark()
  document.getElementById(STYLE_ID)?.remove()
}
