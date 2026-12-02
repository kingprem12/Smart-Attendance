import React, { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { DateField, TimeField } from '@/components/DateTimeFields'

/**
 * These cover what the native picker never could.
 *
 * `@react-native-community/datetimepicker` was tried first and could not be
 * linked (see the note in DateTimeFields.tsx); it also could not be rendered
 * under Jest, so "picking a date fills the field" was only ever checked by
 * hand. Drawing the picker in JavaScript makes that assertion routine.
 */

/** A harness that holds state, so a change is observable the way a form sees it. */
const Harness = ({
  Component, initial = '',
}: { Component: typeof DateField | typeof TimeField; initial?: string }) => {
  const [value, setValue] = useState(initial)
  return (
    <>
      <Component value={value} onChange={setValue} />
    </>
  )
}

describe('DateField', () => {
  it('still accepts typing, formatting as the employee goes', () => {
    render(<Harness Component={DateField} />)
    const input = screen.getByPlaceholderText('DD-MM-YYYY')
    fireEvent.changeText(input, '03092026')
    expect(input.props.value).toBe('03-09-2026')
  })

  it('fills the field from the calendar', () => {
    render(<Harness Component={DateField} initial="03-09-2026" />)
    fireEvent.press(screen.getByLabelText('Choose a date from the calendar'))

    fireEvent.press(screen.getByLabelText('11 September 2026'))
    expect(screen.getByPlaceholderText('DD-MM-YYYY').props.value).toBe('11-09-2026')
  })

  it('closes the calendar once a day is chosen', () => {
    render(<Harness Component={DateField} initial="03-09-2026" />)
    fireEvent.press(screen.getByLabelText('Choose a date from the calendar'))
    fireEvent.press(screen.getByLabelText('11 September 2026'))

    expect(screen.queryByLabelText('Next month')).toBeNull()
  })

  it('moves between months, and can pick a date in another one', () => {
    render(<Harness Component={DateField} initial="03-09-2026" />)
    fireEvent.press(screen.getByLabelText('Choose a date from the calendar'))

    fireEvent.press(screen.getByLabelText('Next month'))
    expect(screen.getByText('October 2026')).toBeTruthy()

    fireEvent.press(screen.getByLabelText('5 October 2026'))
    expect(screen.getByPlaceholderText('DD-MM-YYYY').props.value).toBe('05-10-2026')
  })

  it('reopens on the month the field shows, not where it was left', () => {
    render(<Harness Component={DateField} initial="03-09-2026" />)
    fireEvent.press(screen.getByLabelText('Choose a date from the calendar'))
    fireEvent.press(screen.getByLabelText('Next month'))
    fireEvent.press(screen.getByLabelText('Close'))

    fireEvent.press(screen.getByLabelText('Choose a date from the calendar'))
    expect(screen.getByText('September 2026')).toBeTruthy()
  })

  it('leaves the field untouched when the calendar is cancelled', () => {
    render(<Harness Component={DateField} initial="03-09-2026" />)
    fireEvent.press(screen.getByLabelText('Choose a date from the calendar'))
    fireEvent.press(screen.getByText('Cancel'))

    expect(screen.getByPlaceholderText('DD-MM-YYYY').props.value).toBe('03-09-2026')
  })

  it('opens on a real month when the field is empty or half-typed', () => {
    render(<Harness Component={DateField} initial="03-" />)
    fireEvent.press(screen.getByLabelText('Choose a date from the calendar'))
    // Falls back to today rather than crashing on an unparseable value.
    expect(screen.getByLabelText('Next month')).toBeTruthy()
  })
})

describe('TimeField', () => {
  it('echoes a 24-hour value back in AM/PM', () => {
    render(<Harness Component={TimeField} initial="17:30" />)
    expect(screen.getByText('5:30 PM')).toBeTruthy()
  })

  it('writes the chosen time as 24-hour, only once confirmed', () => {
    render(<Harness Component={TimeField} initial="09:00" />)
    fireEvent.press(screen.getByLabelText('Choose a time'))

    fireEvent.press(screen.getByText('2'))
    fireEvent.press(screen.getByText('45'))
    fireEvent.press(screen.getByText('PM'))
    fireEvent.press(screen.getByText('Done'))

    expect(screen.getByPlaceholderText('HH:MM').props.value).toBe('14:45')
  })

  it('discards the draft when cancelled', () => {
    render(<Harness Component={TimeField} initial="09:00" />)
    fireEvent.press(screen.getByLabelText('Choose a time'))
    fireEvent.press(screen.getByText('PM'))
    fireEvent.press(screen.getByText('Cancel'))

    expect(screen.getByPlaceholderText('HH:MM').props.value).toBe('09:00')
  })

  it('shows no AM/PM echo for a partial value', () => {
    render(<Harness Component={TimeField} initial="1" />)
    expect(screen.queryByText(/AM|PM/)).toBeNull()
  })
})
