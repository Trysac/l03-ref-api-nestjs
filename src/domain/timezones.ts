/** Venue time zones for display and iCal (spec 3.8). Intl first, built-in rules for the seed zones as fallback. */

const PATTERN = /^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+$|^UTC$/;
const DAY = 86_400_000;
const HOUR = 3_600_000;

function nthSunday(year: number, month: number, n: number): Date {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (7 - first.getUTCDay()) % 7;
  return new Date(first.getTime() + (offset + 7 * (n - 1)) * DAY);
}

/** 00:00 UTC of the last Sunday of the month (month is 1-12). */
export function lastSunday(year: number, month: number): Date {
  const last = new Date(Date.UTC(year, month, 1) - DAY);
  return new Date(last.getTime() - last.getUTCDay() * DAY);
}

const toronto = (utc: Date): number => {
  const start = nthSunday(utc.getUTCFullYear(), 3, 2).getTime() + 7 * HOUR;
  const end = nthSunday(utc.getUTCFullYear(), 11, 1).getTime() + 6 * HOUR;
  return utc.getTime() >= start && utc.getTime() < end ? -240 : -300;
};

const madrid = (utc: Date): number => {
  const start = lastSunday(utc.getUTCFullYear(), 3).getTime() + HOUR;
  const end = lastSunday(utc.getUTCFullYear(), 10).getTime() + HOUR;
  return utc.getTime() >= start && utc.getTime() < end ? 120 : 60;
};

export const FALLBACK: Readonly<Record<string, (utc: Date) => number>> = {
  'America/Toronto': toronto,
  'Europe/Madrid': madrid,
  'America/Lima': () => -300,
  UTC: () => 0,
};

function formatter(name: string): Intl.DateTimeFormat | null {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: name,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
  } catch {
    return null;
  }
}

export function formatOffset(minutes: number): string {
  const sign = minutes >= 0 ? '+' : '-';
  const abs = Math.abs(minutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}${String(abs % 60).padStart(2, '0')}`;
}

export function utcOffsetMinutes(name: string, utc: Date): number {
  const fmt = formatter(name);
  if (fmt) {
    const p: Record<string, number> = {};
    for (const part of fmt.formatToParts(utc)) if (part.type !== 'literal') p[part.type] = Number(part.value);
    const asUtc = Date.UTC(
      p.year as number,
      (p.month as number) - 1,
      p.day as number,
      p.hour as number,
      p.minute as number,
      p.second as number,
    );
    return Math.round((asUtc - Math.floor(utc.getTime() / 1000) * 1000) / 60_000);
  }
  const rule = FALLBACK[name];
  return rule ? rule(utc) : 0;
}

export function isValidTimezone(name: string): boolean {
  if (!PATTERN.test(name)) return false;
  if (name in FALLBACK || formatter(name) !== null) return true;
  return formatter('UTC') === null; // no tz database at all: accept the well-formed name
}

export function toLocal(name: string, utc: Date): Date {
  return new Date(utc.getTime() + utcOffsetMinutes(name, utc) * 60_000);
}
