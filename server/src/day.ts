// The calendar day a moment belongs to, for daily budgets, credits and costs. It follows the server's
// time zone (TZ, set in the Innkeeper under Server), so a new day starts at local midnight, not at UTC midnight.

/** "YYYY-MM-DD" of `ms` in the server's own time zone. */
export function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
