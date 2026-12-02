/**
 * Runs an async mapper over a list, a few at a time.
 *
 * `Promise.all` over every row opens every query at once. For a payroll run
 * that is one burst of three or four queries per person, and a hundred people
 * is four hundred concurrent queries against a pool that holds a handful —
 * which exhausts the database's connections rather than the pool's queue
 * (found 2026-10-22, in the test suite, where it surfaced as an unrelated
 * file failing at random).
 *
 * Order of results matches the input, so callers can zip them back together.
 */
export const mapWithLimit = async <T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
  const results = new Array<R>(items.length)
  let next = 0

  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await mapper(items[index]!, index)
    }
  }

  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker),
  )
  return results
}
