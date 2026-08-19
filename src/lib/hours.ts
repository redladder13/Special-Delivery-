/**
 * Business hours, scheduling slots and ETA maths.
 *
 * Pure and timezone-aware without pulling in a date library: everything is
 * expressed in the business timezone (America/Los_Angeles by default) via
 * Intl, and converted back to real instants for storage.
 */

export interface DayHours {
  weekday: number; // 0 = Sunday
  is_closed: boolean;
  open_time: string; // 'HH:MM' or 'HH:MM:SS'
  close_time: string;
}

interface ZonedParts {
  year: number; month: number; day: number;
  hour: number; minute: number; weekday: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short',
  });
}

export function zonedParts(date: Date, timeZone: string): ZonedParts {
  const parts = formatter(timeZone).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    // Intl renders midnight as hour 24 in some locales/engines; normalise.
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    weekday: Math.max(0, WEEKDAYS.indexOf(get('weekday'))),
  };
}

function tzOffsetMs(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, date.getUTCSeconds());
  return asUtc - date.getTime();
}

/** Turn a wall-clock time in `timeZone` into the instant it refers to. */
export function zonedTimeToUtc(
  year: number, month: number, day: number,
  hour: number, minute: number, timeZone: string,
): Date {
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const first = new Date(naive - tzOffsetMs(new Date(naive), timeZone));
  // One correction pass handles DST boundaries.
  const offset = tzOffsetMs(first, timeZone);
  return new Date(naive - offset);
}

export function parseHM(value: string): { hour: number; minute: number } {
  const [h, m] = value.split(':');
  return { hour: Number(h) || 0, minute: Number(m) || 0 };
}

function minutesOfDay(value: string): number {
  const { hour, minute } = parseHM(value);
  return hour * 60 + minute;
}

export interface OpenWindow {
  start: Date;
  end: Date;
}

/** The open window for a given local calendar day, or null when closed.
 *  A close time at or before the open time is read as closing after midnight. */
export function windowForDay(
  year: number, month: number, day: number,
  hours: DayHours[], timeZone: string,
): OpenWindow | null {
  const probe = zonedTimeToUtc(year, month, day, 12, 0, timeZone);
  const weekday = zonedParts(probe, timeZone).weekday;
  const spec = hours.find((h) => h.weekday === weekday);
  if (!spec || spec.is_closed) return null;

  const open = parseHM(spec.open_time);
  const start = zonedTimeToUtc(year, month, day, open.hour, open.minute, timeZone);

  const closesNextDay = minutesOfDay(spec.close_time) <= minutesOfDay(spec.open_time);
  const close = parseHM(spec.close_time);
  const endBase = new Date(
    zonedTimeToUtc(year, month, day, 12, 0, timeZone).getTime() +
      (closesNextDay ? 24 * 60 * 60 * 1000 : 0),
  );
  const endParts = zonedParts(endBase, timeZone);
  const end = zonedTimeToUtc(
    endParts.year, endParts.month, endParts.day, close.hour, close.minute, timeZone,
  );

  return end > start ? { start, end } : null;
}

export function isOpenAt(date: Date, hours: DayHours[], timeZone: string): boolean {
  const today = zonedParts(date, timeZone);
  // Check yesterday too, for windows that run past midnight.
  const yesterday = zonedParts(new Date(date.getTime() - 24 * 60 * 60 * 1000), timeZone);
  for (const p of [yesterday, today]) {
    const win = windowForDay(p.year, p.month, p.day, hours, timeZone);
    if (win && date >= win.start && date < win.end) return true;
  }
  return false;
}

/** The next window that starts at or after `date`, within the horizon. */
export function nextOpenWindow(
  date: Date, hours: DayHours[], timeZone: string, horizonDays = 7,
): OpenWindow | null {
  for (let i = 0; i <= horizonDays; i++) {
    const probe = new Date(date.getTime() + i * 24 * 60 * 60 * 1000);
    const p = zonedParts(probe, timeZone);
    const win = windowForDay(p.year, p.month, p.day, hours, timeZone);
    if (!win) continue;
    if (win.end <= date) continue;
    return { start: win.start > date ? win.start : date, end: win.end };
  }
  return null;
}

/** Stable bucket identifier used for kitchen pacing, e.g. '2026-08-19T17:15'. */
export function slotKey(date: Date, slotMinutes: number, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  const bucket = Math.floor(p.minute / slotMinutes) * slotMinutes;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(bucket)}`;
}

export interface SlotOption {
  /** ISO instant the slot starts at. */
  startsAt: string;
  slotKey: string;
  label: string;
}

/** Candidate slots a customer can schedule into, across the horizon. */
export function buildSlots(
  from: Date,
  hours: DayHours[],
  opts: { timeZone: string; slotMinutes: number; horizonDays: number; leadMinutes: number },
): SlotOption[] {
  const out: SlotOption[] = [];
  const earliest = new Date(from.getTime() + opts.leadMinutes * 60_000);

  for (let i = 0; i <= opts.horizonDays; i++) {
    const probe = new Date(from.getTime() + i * 24 * 60 * 60 * 1000);
    const p = zonedParts(probe, opts.timeZone);
    const win = windowForDay(p.year, p.month, p.day, hours, opts.timeZone);
    if (!win) continue;

    // Align the first slot to the grid.
    const startMs = Math.max(win.start.getTime(), earliest.getTime());
    const step = opts.slotMinutes * 60_000;
    let cursor = Math.ceil(startMs / step) * step;

    while (cursor < win.end.getTime()) {
      const at = new Date(cursor);
      out.push({
        startsAt: at.toISOString(),
        slotKey: slotKey(at, opts.slotMinutes, opts.timeZone),
        label: labelFor(at, opts.timeZone),
      });
      cursor += step;
    }
  }
  return out;
}

export function labelFor(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', hour: 'numeric', minute: '2-digit',
  }).format(date);
}

export function formatWindow(start: Date, end: Date, timeZone: string): string {
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone, hour: 'numeric', minute: '2-digit',
  });
  return `${time.format(start)} – ${time.format(end)}`;
}

/** Delivery window quoted to the customer, padded either side of the estimate. */
export function etaWindow(
  from: Date,
  opts: { prepMinutes: number; travelMinutes: number; paddingMinutes: number },
): { readyAt: Date; start: Date; end: Date } {
  const readyAt = new Date(from.getTime() + opts.prepMinutes * 60_000);
  const centre = new Date(readyAt.getTime() + opts.travelMinutes * 60_000);
  return {
    readyAt,
    start: new Date(centre.getTime() - opts.paddingMinutes * 60_000),
    end: new Date(centre.getTime() + opts.paddingMinutes * 60_000),
  };
}
