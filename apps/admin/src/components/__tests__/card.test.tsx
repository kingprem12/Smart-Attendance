import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Card, CardContent, CardHeader, CardTitle } from '../ui'

/**
 * The card's top padding (DENDO, 2026-10-27).
 *
 * CardContent used to carry a flat `pt-0 sm:pt-0`, on the assumption that a
 * CardHeader above it supplies the top padding. On the many cards that have no
 * header, that left the first line of text one pixel off the top border.
 *
 * The `sm:pt-0` made it worse than it looks: a caller passing `p-6` overrode
 * only the base `pt-0`, so above 640px — every desktop — the top padding went
 * back to zero and the obvious fix at the usage site did nothing.
 *
 * jsdom applies no Tailwind, so these assert the emitted classes. That is the
 * layer the bug lived in: tailwind-merge resolving one group and not the other.
 */
describe('CardContent padding', () => {
  const classesOf = (ui: React.ReactElement) =>
    render(ui).container.querySelector('[data-testid="content"]')!.className
  /** Whole class tokens, so `[&:not(:first-child)]:pt-0` is not read as `pt-0`. */
  const tokensOf = (ui: React.ReactElement) => classesOf(ui).split(/\s+/)

  it('PADS THE TOP WHEN THE CARD HAS NO HEADER', () => {
    const tokens = tokensOf(
      <Card>
        <CardContent data-testid="content">Today’s shift</CardContent>
      </Card>,
    )
    // Nothing may zero the top padding unconditionally — at any breakpoint.
    expect(tokens).not.toContain('pt-0')
    expect(tokens).not.toContain('sm:pt-0')
    expect(tokens).toContain('p-5')
  })

  it('still lets a header card drop it, so the gap is not doubled', () => {
    const cls = classesOf(
      <Card>
        <CardHeader><CardTitle>Leave</CardTitle></CardHeader>
        <CardContent data-testid="content">rows</CardContent>
      </Card>,
    )
    // Conditional on position rather than flat, so only a card WITH a header
    // loses the padding.
    expect(cls).toContain('[&:not(:first-child)]:pt-0')
  })

  /**
   * The responsive default is two classes in two breakpoint groups, and
   * tailwind-merge resolves each group on its own. An unprefixed override
   * therefore wins the base group and loses the sm: one, which is how a
   * `p-0` card came back with 24px of padding on every desktop. A caller
   * that overrides the padding has to say both.
   */
  it('A BARE OVERRIDE DOES NOT REACH THE sm: GROUP — CALLERS MUST SAY BOTH', () => {
    const bare = tokensOf(
      <Card>
        <CardContent data-testid="content" className="p-0">x</CardContent>
      </Card>,
    )
    expect(bare).toContain('p-0')
    expect(bare).toContain('sm:p-6')   // still there: this is the trap

    const both = tokensOf(
      <Card>
        <CardContent data-testid="content" className="p-0 sm:p-0">x</CardContent>
      </Card>,
    )
    expect(both).toContain('sm:p-0')
    expect(both).not.toContain('sm:p-6')
  })

  it('KEEPS A CALLER’S OWN PADDING AT EVERY BREAKPOINT', () => {
    const tokens = tokensOf(
      <Card>
        <CardContent data-testid="content" className="p-6">x</CardContent>
      </Card>,
    )
    expect(tokens).toContain('p-6')
    // The old base emitted `sm:p-6 sm:pt-0`; a caller's unprefixed `p-6` never
    // reached that group, so the sm: zero survived and won on desktop.
    expect(tokens).not.toContain('sm:pt-0')
  })
})
