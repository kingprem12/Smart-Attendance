import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Nothing, Panel, PanelRow } from '@/components/ui/panel'
import { TablePanel, TBody, TD, TR } from '@/components/ui/table'

/**
 * The employee website's list pattern (2026-10-27).
 *
 * jsdom applies no Tailwind, so what can be asserted here is the class tokens
 * emitted and the structure. Both have already cost a bug: a bare `p-0` lost
 * to CardContent's own `sm:p-6` above 640px, and a row that was a Card made
 * `closest('div.rounded-xl')` in a test match the whole panel.
 */
describe('Panel', () => {
  it('IS A LANDMARK NAMED BY ITS TITLE, SO A TEST CAN SCOPE TO ONE PANEL', () => {
    render(
      <>
        <Panel title="Leave"><p>one</p></Panel>
        <Panel title="Work from home"><p>two</p></Panel>
      </>,
    )
    expect(screen.getByRole('region', { name: 'Work from home' })).toHaveTextContent('two')
    expect(screen.getByRole('region', { name: 'Leave' })).not.toHaveTextContent('two')
  })

  it('KILLS THE PADDING AT EVERY BREAKPOINT, NOT JUST THE BASE ONE', () => {
    const { container } = render(<Panel title="Leave"><p>one</p></Panel>)
    // tailwind-merge resolves each breakpoint group separately: without the
    // `sm:p-0` the panel comes back with 24px of padding on a desktop.
    const content = container.querySelector('section > div > div')!
    const tokens = content.className.split(/\s+/)
    expect(tokens).toContain('p-0')
    expect(tokens).toContain('sm:p-0')
    expect(tokens).not.toContain('sm:p-6')
  })

  it('shows the count as a chip, and shows nothing at zero', () => {
    const { rerender } = render(<Panel title="Leave" count={3}><p>one</p></Panel>)
    expect(screen.getByText('3')).toBeInTheDocument()

    rerender(<Panel title="Leave" count={0}><p>one</p></Panel>)
    expect(screen.queryByText('0')).toBeNull()
  })

  it('puts the action and the footer in the frame with the rows', () => {
    render(
      <Panel title="Leave" action={<button type="button">Apply</button>} footer={<p>Page 1</p>}>
        <p>a row</p>
      </Panel>,
    )
    const panel = screen.getByRole('region', { name: 'Leave' })
    expect(panel).toHaveTextContent('Apply')
    expect(panel).toHaveTextContent('Page 1')
  })
})

describe('PanelRow', () => {
  it('COLOURS THE EDGE WITHOUT ANNOUNCING IT — THE BADGE SAYS THE STATE', () => {
    const { container } = render(
      <PanelRow accent="warning">
        <span>pending</span>
      </PanelRow>,
    )
    const bar = container.querySelector('span[aria-hidden]')!
    expect(bar.className).toContain('bg-warning')
    // Hidden from assistive technology on purpose: it repeats the badge.
    expect(bar).toHaveAttribute('aria-hidden')
  })

  it('draws no bar at all when the row has no state', () => {
    const { container } = render(<PanelRow><span>a row</span></PanelRow>)
    expect(container.querySelector('span[aria-hidden]')).toBeNull()
  })

  it('is findable as one row, not as the panel around it', () => {
    render(
      <Panel title="Leave">
        <PanelRow accent="success"><span>first</span></PanelRow>
        <PanelRow accent="destructive"><span>second</span></PanelRow>
      </Panel>,
    )
    const row = screen.getByText('second').closest('[data-panel-row]')!
    expect(row).not.toHaveTextContent('first')
  })
})

describe('Nothing', () => {
  it('says why the list is empty without a box of its own', () => {
    const { container } = render(<Nothing title="No leave applied for yet" hint="Apply above." />)
    expect(screen.getByText('No leave applied for yet')).toBeInTheDocument()
    expect(screen.getByText('Apply above.')).toBeInTheDocument()
    // Short, because an empty list should not be taller than a full one.
    expect(container.firstElementChild!.className).toContain('py-6')
  })
})

describe('TablePanel', () => {
  const rows = (
    <TBody>
      <TR><TD>a row</TD></TR>
    </TBody>
  )

  it('IS ONE FRAME: THE NAME, THE COUNT, THE FILTERS, THE TABLE AND THE PAGER', () => {
    render(
      <TablePanel
        title="Active employees"
        count={42}
        action={<button type="button">Add employee</button>}
        filters={<label>Status</label>}
        footer={<p>Showing 1–20 of 42</p>}
      >
        {rows}
      </TablePanel>,
    )
    const panel = screen.getByRole('region', { name: 'Active employees' })
    for (const text of ['42', 'Add employee', 'Status', 'a row', 'Showing 1–20 of 42']) {
      expect(panel).toHaveTextContent(text)
    }
    // One frame, not a panel wrapped around a table that draws its own.
    expect(panel.querySelectorAll('.rounded-xl')).toHaveLength(1)
  })

  it('names the panel for assistive technology even when a tab row replaces the title', () => {
    render(
      <TablePanel title="Leave requests" heading={<nav>Leave · Permission</nav>}>
        {rows}
      </TablePanel>,
    )
    // The tabs say "Leave"; a heading repeating it would say it twice.
    expect(screen.getByRole('region', { name: 'Leave requests' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Leave requests' })).toBeNull()
    expect(screen.getByRole('navigation')).toBeInTheDocument()
  })

  it('leaves out the filter row and the footer when there are none', () => {
    const { container } = render(<TablePanel title="Departments">{rows}</TablePanel>)
    // Header, then the table — nothing else drawing a line across the card.
    expect(container.querySelectorAll('.border-t')).toHaveLength(1)
  })
})
