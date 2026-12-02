/**
 * How many people a picker loads at once.
 *
 * The server caps `pageSize` at 100 (`paginationSchema`, TECH_STACK §79) and
 * REJECTS anything larger with a 422 rather than clamping it — so asking for
 * more does not get you more, it gets you an empty picker. That is exactly
 * what happened on 2026-10-16: four screens asked for 200 and silently showed
 * no one, because the page tests mock the query and never saw the parameters.
 *
 * `employeePickerNote` is what keeps the other failure honest: at more than
 * 100 active people a picker would quietly stop listing everybody.
 */
export const EMPLOYEE_PAGE_SIZE = 100

/**
 * Tells the user when a picker is not showing everyone, or null when it is.
 *
 * DENDO has five employees today, so this is a guard rather than a feature —
 * but a picker that silently omits people is the kind of thing nobody notices
 * until someone is missing from a payslip run.
 */
export const employeePickerNote = (
  loaded: number | undefined,
  total: number | undefined,
): string | null =>
  loaded !== undefined && total !== undefined && total > loaded
    ? `Showing the first ${loaded} of ${total}. Use the Employees page if someone is missing.`
    : null
