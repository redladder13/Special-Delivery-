import { describe, expect, it } from 'vitest';
import {
  buildSlots, etaWindow, isOpenAt, nextOpenWindow, slotKey, windowForDay, zonedTimeToUtc,
} from './hours';
import type { DayHours } from './hours';

const TZ = 'America/Los_Angeles';

const week = (over: Partial<DayHours> = {}): DayHours[] =>
  Array.from({ length: 7 }, (_, weekday) => ({
    weekday, is_closed: false, open_time: '11:00', close_time: '21:00', ...over,
  }));

describe('zonedTimeToUtc', () => {
  it('resolves a summer wall-clock time at PDT (UTC-7)', () => {
    expect(zonedTimeToUtc(2026, 8, 19, 11, 0, TZ).toISOString()).toBe('2026-08-19T18:00:00.000Z');
  });
  it('resolves a winter wall-clock time at PST (UTC-8)', () => {
    expect(zonedTimeToUtc(2026, 1, 15, 11, 0, TZ).toISOString()).toBe('2026-01-15T19:00:00.000Z');
  });
});

describe('windowForDay', () => {
  it('returns the local open window as real instants', () => {
    const win = windowForDay(2026, 8, 19, week(), TZ)!;
    expect(win.start.toISOString()).toBe('2026-08-19T18:00:00.000Z');
    expect(win.end.toISOString()).toBe('2026-08-20T04:00:00.000Z');
  });

  it('returns null on a closed day', () => {
    expect(windowForDay(2026, 8, 19, week({ is_closed: true }), TZ)).toBeNull();
  });

  it('reads a close time at or before the open time as closing after midnight', () => {
    const win = windowForDay(2026, 8, 19, week({ open_time: '17:00', close_time: '01:00' }), TZ)!;
    expect(win.end.getTime() - win.start.getTime()).toBe(8 * 60 * 60 * 1000);
  });
});

describe('isOpenAt', () => {
  const hours = week();
  it('is open mid-service', () => {
    expect(isOpenAt(new Date('2026-08-19T20:00:00Z'), hours, TZ)).toBe(true); // 1pm local
  });
  it('is closed before opening', () => {
    expect(isOpenAt(new Date('2026-08-19T15:00:00Z'), hours, TZ)).toBe(false); // 8am local
  });
  it('is closed after close', () => {
    expect(isOpenAt(new Date('2026-08-20T05:00:00Z'), hours, TZ)).toBe(false); // 10pm local
  });
  it('stays open in a window that runs past midnight', () => {
    const late = week({ open_time: '17:00', close_time: '02:00' });
    expect(isOpenAt(new Date('2026-08-20T08:00:00Z'), late, TZ)).toBe(true); // 1am local
  });
});

describe('nextOpenWindow', () => {
  it('returns today when service has not started yet', () => {
    const win = nextOpenWindow(new Date('2026-08-19T15:00:00Z'), week(), TZ)!;
    expect(win.start.toISOString()).toBe('2026-08-19T18:00:00.000Z');
  });

  it('rolls to the next open day after close', () => {
    const win = nextOpenWindow(new Date('2026-08-20T06:00:00Z'), week(), TZ)!;
    expect(win.start.toISOString()).toBe('2026-08-20T18:00:00.000Z');
  });

  it('skips closed days', () => {
    const hours = week().map((h) => (h.weekday === 4 ? { ...h, is_closed: true } : h));
    // 2026-08-20 is a Thursday (weekday 4).
    const win = nextOpenWindow(new Date('2026-08-20T06:00:00Z'), hours, TZ)!;
    expect(win.start.toISOString()).toBe('2026-08-21T18:00:00.000Z');
  });

  it('returns null when nothing is open inside the horizon', () => {
    expect(nextOpenWindow(new Date('2026-08-19T15:00:00Z'), week({ is_closed: true }), TZ)).toBeNull();
  });
});

describe('slotKey', () => {
  it('buckets a time down to the slot grid in local time', () => {
    expect(slotKey(new Date('2026-08-19T20:07:00Z'), 15, TZ)).toBe('2026-08-19T13:00');
    expect(slotKey(new Date('2026-08-19T20:52:00Z'), 15, TZ)).toBe('2026-08-19T13:45');
  });
});

describe('buildSlots', () => {
  it('offers slots on the grid, respecting the lead time', () => {
    const slots = buildSlots(new Date('2026-08-19T19:03:00Z'), week(), {
      timeZone: TZ, slotMinutes: 15, horizonDays: 0, leadMinutes: 30,
    });
    expect(slots[0].startsAt).toBe('2026-08-19T19:45:00.000Z');
    expect(slots.at(-1)!.startsAt).toBe('2026-08-20T03:45:00.000Z');
  });

  it('produces no slots for a closed horizon', () => {
    const slots = buildSlots(new Date('2026-08-19T19:00:00Z'), week({ is_closed: true }), {
      timeZone: TZ, slotMinutes: 15, horizonDays: 2, leadMinutes: 30,
    });
    expect(slots).toHaveLength(0);
  });
});

describe('etaWindow', () => {
  it('pads a window around prep plus travel', () => {
    const { readyAt, start, end } = etaWindow(new Date('2026-08-19T20:00:00Z'), {
      prepMinutes: 20, travelMinutes: 30, paddingMinutes: 10,
    });
    expect(readyAt.toISOString()).toBe('2026-08-19T20:20:00.000Z');
    expect(start.toISOString()).toBe('2026-08-19T20:40:00.000Z');
    expect(end.toISOString()).toBe('2026-08-19T21:00:00.000Z');
  });
});
