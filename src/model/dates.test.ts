import { daysLeft, formatDate } from './dates';

describe('daysLeft', () => {
  const now = new Date(2026, 10, 25, 9, 0);
  it('counts calendar days, not 24-hour blocks', () => {
    expect(daysLeft('2026-11-25T23:00:00', now)).toBe(0);
    expect(daysLeft('2026-11-26T08:00:00', now)).toBe(1);
    expect(daysLeft('2027-01-08T12:00:00', now)).toBe(44);
  });
  it('is null when there is nothing to read', () => {
    expect(daysLeft(undefined, now)).toBeNull();
    expect(daysLeft('not a date', now)).toBeNull();
  });
});

describe('formatDate', () => {
  it('shows the time only for a date-time', () => {
    expect(formatDate('2026-11-25', 'fr')).not.toMatch(/\d{1,2}:\d{2}/);
    expect(formatDate('2027-01-08T11:00:00+00:00', 'fr')).toMatch(/\d{1,2}:\d{2}/);
  });
  it('gives back unreadable text as it came', () => {
    expect(formatDate('bientôt', 'fr')).toBe('bientôt');
    expect(formatDate(undefined, 'fr')).toBe('');
  });
  it('reads a bare TED day as that day here, not the day before', () => {
    const now = new Date(2026, 10, 25, 10, 0);
    expect(daysLeft('2026-11-26', now)).toBe(1);
    expect(formatDate('2026-12-15', 'fr')).toBe('15 déc. 2026');
  });
});
