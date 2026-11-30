import { notImplemented } from './stub';

/** Oracle `timeutil.parse_timestamp`: RFC 3339 to an instant. */
export function parseTimestamp(value: string): Date {
  return notImplemented(`parseTimestamp(${value})`);
}

/** Oracle `timeutil.format_timestamp`: UTC `Z` form, milliseconds only when present. */
export function formatTimestamp(value: Date): string {
  return notImplemented(`formatTimestamp(${value.getTime()})`);
}

/** Oracle `timeutil.is_rfc3339`. */
export function isRfc3339(value: string): boolean {
  return notImplemented(`isRfc3339(${value})`);
}
