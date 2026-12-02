import { errorMessage } from '@/lib/errors'

const rejection = (data: unknown) => ({ status: 422, data })

describe('errorMessage', () => {
  it('prefers the field messages over the generic validation line', () => {
    // What the backend actually sends for a mistyped confirmation: the useful
    // part is in `errors`, and `message` says nothing.
    expect(
      errorMessage(
        rejection({
          success: false,
          code: 'VALIDATION_FAILED',
          message: 'The request could not be processed.',
          errors: [{ field: 'confirmAccountNumber', message: 'The account numbers do not match.' }],
        }),
      ),
    ).toBe('The account numbers do not match.')
  })

  it('shows every field that was wrong, so they are fixed in one pass', () => {
    expect(
      errorMessage(
        rejection({
          success: false,
          code: 'VALIDATION_FAILED',
          message: 'The request could not be processed.',
          errors: [
            { field: 'ifscCode', message: 'Enter a valid IFSC code, e.g. HDFC0001234' },
            { field: 'accountNumber', message: 'An account number is 9 to 18 digits.' },
          ],
        }),
      ),
    ).toBe('Enter a valid IFSC code, e.g. HDFC0001234\nAn account number is 9 to 18 digits.')
  })

  it('does not repeat one message per offending field', () => {
    expect(
      errorMessage(
        rejection({
          success: false,
          code: 'VALIDATION_FAILED',
          message: 'The request could not be processed.',
          errors: [
            { field: 'accountNumber', message: 'An account number is 9 to 18 digits.' },
            { field: 'confirmAccountNumber', message: 'An account number is 9 to 18 digits.' },
          ],
        }),
      ),
    ).toBe('An account number is 9 to 18 digits.')
  })

  it('keeps using the top-level message when the refusal is not a validation one', () => {
    // Business refusals put the whole explanation in `message` and carry no
    // `errors` — those must not regress.
    expect(
      errorMessage(
        rejection({
          success: false,
          code: 'OUTSIDE_GEOFENCE',
          message: 'You are 2 km from the office.',
        }),
      ),
    ).toBe('You are 2 km from the office.')
  })

  it('falls back when there is no body at all', () => {
    expect(errorMessage(new Error('offline'), 'Could not save your bank details.')).toBe(
      'Could not save your bank details.',
    )
  })
})
