import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearPayslipPrintRules, printPayslip } from '../printPayslip'

/**
 * The printed sheet (DENDO, 2026-10-16).
 *
 * The first version positioned the payslip with `position: absolute; top: 0`,
 * measured from the dialog rather than the page, so it printed halfway down an
 * otherwise blank sheet. Raj found that by saving a PDF — nothing in the suite
 * could have.
 *
 * These cover the part that is testable: that the siblings around the payslip
 * are marked for hiding, that nothing inside the payslip is touched, and that
 * the page is put back afterwards whether the print happens or is cancelled.
 */
const mount = () => {
  document.body.innerHTML = `
    <div id="root">
      <div class="sidebar">Admin navigation</div>
      <div class="page">
        <div class="dialog-wrapper">
          <div class="backdrop"></div>
          <div role="dialog">
            <div class="dialog-header">Payslip</div>
            <div class="dialog-body">
              <div id="payslip-document">
                <header><img src="/brand/dendo-logo.png" alt="" /></header>
                <table><tbody><tr><td>Basic</td></tr></tbody></table>
              </div>
              <div class="download-row">Download</div>
            </div>
          </div>
        </div>
      </div>
    </div>`
}

beforeEach(() => {
  mount()
  vi.spyOn(window, 'print').mockImplementation(() => {})
})

afterEach(() => {
  clearPayslipPrintRules()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

const chain = () => [...document.querySelectorAll('.payslip-print-chain')]

describe('printPayslip', () => {
  it('prints', () => {
    printPayslip()
    expect(window.print).toHaveBeenCalled()
  })

  it('installs its rules as a print-only stylesheet', () => {
    printPayslip()
    const style = document.getElementById('payslip-print-rules') as HTMLStyleElement
    expect(style).toBeTruthy()
    expect(style.media).toBe('print')
    // A4 portrait, not the landscape the attendance reports claim.
    expect(style.textContent).toContain('size: A4 portrait')
  })

  // Marking every ancestor is what lets the siblings beside them be hidden,
  // which is what empties the page around the payslip.
  it('marks every ancestor of the payslip, up to the body', () => {
    printPayslip()
    const marked = chain().map((el) => el.className.replace(' payslip-print-chain', '').trim())
    expect(marked).toEqual(
      expect.arrayContaining(['dialog-body', 'dialog-wrapper', 'page']),
    )
    expect(document.querySelector('[role="dialog"]')).toHaveClass('payslip-print-chain')
    expect(document.getElementById('root')).toHaveClass('payslip-print-chain')
    expect(document.body).toHaveClass('payslip-printing')
  })

  // The payslip's own layout must print exactly as designed, so nothing inside
  // it may be marked or restyled.
  it('touches nothing inside the payslip', () => {
    printPayslip()
    const document_ = document.getElementById('payslip-document')!
    expect(document_).not.toHaveClass('payslip-print-chain')
    expect(document_.querySelectorAll('.payslip-print-chain')).toHaveLength(0)
    expect(document_.getAttribute('style')).toBeNull()
  })

  it('leaves the sidebar and the download button unmarked, so they are hidden', () => {
    printPayslip()
    expect(document.querySelector('.sidebar')).not.toHaveClass('payslip-print-chain')
    expect(document.querySelector('.download-row')).not.toHaveClass('payslip-print-chain')
    expect(document.querySelector('.backdrop')).not.toHaveClass('payslip-print-chain')
  })

  it('puts the page back once the print dialog closes', () => {
    printPayslip()
    expect(chain().length).toBeGreaterThan(0)

    window.dispatchEvent(new Event('afterprint'))
    expect(chain()).toHaveLength(0)
    expect(document.body).not.toHaveClass('payslip-printing')
  })

  // A browser that never fires afterprint would otherwise leave the panel
  // stuck in printing state.
  it('puts the page back even if afterprint never fires', () => {
    vi.useFakeTimers()
    printPayslip()
    expect(chain().length).toBeGreaterThan(0)

    vi.advanceTimersByTime(1000)
    expect(chain()).toHaveLength(0)
    vi.useRealTimers()
  })

  it('closing the dialog clears the rules and the marks', () => {
    printPayslip()
    clearPayslipPrintRules()
    expect(document.getElementById('payslip-print-rules')).toBeNull()
    expect(chain()).toHaveLength(0)
    expect(document.body).not.toHaveClass('payslip-printing')
  })

  it('does nothing when there is no payslip on the page', () => {
    document.body.innerHTML = '<div id="root"></div>'
    printPayslip()
    expect(window.print).not.toHaveBeenCalled()
  })
})
