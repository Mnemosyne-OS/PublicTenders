/** Dates of a notice, in the person's language. Pure, `now` injected for the tests. */

const DAY_MS = 86_400_000;

/**
 * A notice date. A bare day (TED writes `2026-12-15`) is read as that day
 * HERE: `new Date('2026-12-15')` is midnight UTC, the 14th west of Greenwich.
 */
export function parseNoticeDate(value: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
}

/** Whole calendar days between today and the deadline (0 = closes today, negative = closed). Null when unreadable. */
export function daysLeft(deadline: string | undefined, now: Date = new Date()): number | null {
  if (!deadline) return null;
  const end = parseNoticeDate(deadline);
  if (Number.isNaN(end.getTime())) return null;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfEnd = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();
  return Math.round((startOfEnd - startOfToday) / DAY_MS);
}

/** "8 janv. 2027, 12:00" for a date-time, "25 nov. 2026" for a day. The raw text when unreadable. */
export function formatDate(value: string | undefined, lang: string): string {
  if (!value) return '';
  const d = parseNoticeDate(value);
  if (Number.isNaN(d.getTime())) return value;
  const withTime = value.includes('T');
  return new Intl.DateTimeFormat(lang, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(d);
}
