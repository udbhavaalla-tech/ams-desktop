import { describe, expect, it } from 'vitest';
import { expandCalendarEventOccurrences, formatDate } from '../src/shared/business';

describe('calendar event recurrence', () => {
  const event = { id: 4, start_at: '2026-01-31T09:00:00', end_at: '2026-01-31T10:00:00' };

  it('expands monthly from the original day without drifting after February', () => {
    const rows = expandCalendarEventOccurrences({ ...event, recurrence: 'monthly' }, new Date(2026, 1, 1), new Date(2026, 3, 1));
    expect(rows.map(row => formatDate(row.date))).toEqual(['2026-02-28', '2026-03-31']);
    expect(rows.map(row => row.id)).toEqual(['cal-4-2026-02-28', 'cal-4-2026-03-31']);
    expect(rows.every(row => row.endDate!.getTime() - row.date.getTime() === 3600000)).toBe(true);
  });

  it('handles daily, weekly and single events within the requested window', () => {
    const start = new Date(2026, 1, 1);
    const end = new Date(2026, 1, 8, 23, 59);
    expect(expandCalendarEventOccurrences({ ...event, recurrence: 'daily' }, start, end)).toHaveLength(8);
    expect(expandCalendarEventOccurrences({ ...event, recurrence: 'weekly' }, start, end).map(row => formatDate(row.date))).toEqual(['2026-02-07']);
    expect(expandCalendarEventOccurrences({ ...event, recurrence: 'none' }, start, end)).toEqual([]);
    expect(expandCalendarEventOccurrences({ ...event, start_at: 'invalid', recurrence: 'daily' }, start, end)).toEqual([]);
  });
});
