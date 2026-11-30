import { notImplemented } from './stub';

/** Oracle `timezones._FALLBACK`: tz name to a function giving the UTC offset in minutes at an instant. */
export const FALLBACK: Readonly<Record<string, (utc: Date) => number>> = {
  'America/Toronto': () => notImplemented('FALLBACK Toronto'),
  'Europe/Madrid': () => notImplemented('FALLBACK Madrid'),
  'America/Lima': () => notImplemented('FALLBACK Lima'),
  UTC: () => notImplemented('FALLBACK UTC'),
};

/** Oracle `timezones._last_sunday`: 00:00 UTC of the last Sunday of the month (month is 1-12). */
export function lastSunday(year: number, month: number): Date {
  return notImplemented(`lastSunday(${year}, ${month})`);
}

/** Oracle `timezones.format_offset`: minutes to `+HHMM` / `-HHMM`. */
export function formatOffset(minutes: number): string {
  return notImplemented(`formatOffset(${minutes})`);
}

/** Oracle `timezones.utc_offset_minutes`: 0 for an unknown zone. */
export function utcOffsetMinutes(name: string, utc: Date): number {
  return notImplemented(`utcOffsetMinutes(${name}, ${utc.getTime()})`);
}

/** Oracle `timezones.is_valid_timezone`. */
export function isValidTimezone(name: string): boolean {
  return notImplemented(`isValidTimezone(${name})`);
}

/** Oracle `timezones.to_local`: wall-clock time in `name`, expressed with the UTC getters of the returned Date. */
export function toLocal(name: string, utc: Date): Date {
  return notImplemented(`toLocal(${name}, ${utc.getTime()})`);
}
