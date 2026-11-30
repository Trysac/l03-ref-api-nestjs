import { notImplemented } from './stub';

/** Oracle `ical.FeedEvent`. */
export interface FeedEvent {
  id: string;
  title: string;
  description: string | null;
  start: Date;
  end: Date;
  timezone: string;
  venueName: string;
  updatedAt: Date;
}

/** Oracle `ical.escape_text`: RFC 5545 TEXT escaping. */
export function escapeText(value: string): string {
  return notImplemented(`escapeText(${value})`);
}

/** Oracle `ical.fold`: content lines folded at 75 octets, continuation lines start with a space. */
export function fold(line: string): string[] {
  return notImplemented(`fold(${line.length})`);
}

/** Oracle `ical.render_calendar`: UTC times, no TZID, no VTIMEZONE. */
export function renderCalendar(orgName: string, events: ReadonlyArray<FeedEvent>, now: Date): string {
  return notImplemented(`renderCalendar(${orgName}, ${events.length}, ${now.getTime()})`);
}
