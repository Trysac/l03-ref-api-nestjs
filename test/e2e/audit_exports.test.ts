/** Port of test_audit_exports.py: audit trail (RN-12), CSV export and iCal feed (RN-13). */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import * as jsonpatch from '../../src/domain/jsonpatch';
import {
  type Api,
  ATENEO,
  bookingId,
  EV,
  type Json,
  newEvent,
  ORG_PATH,
  problem,
  uid,
  useApi,
} from '../support/harness';

const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
const TRACEPARENT = `00-${TRACE}-00f067aa0ba902b7-01`;

async function audit(api: Api, query = ''): Promise<Json[]> {
  return (await api.get(`${ORG_PATH}/audit${query}`, { user: 'ava' })).json().data;
}

/** Minimal RFC 4180 reader (quoted cells, doubled quotes, CRLF), equivalent to Python's csv.reader. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

describe('audit and exports', () => {
  const suite = useApi();

  it('test_booking_and_promotion_are_audited_with_trace', async () => {
    const { api } = suite;
    const event = await newEvent(api, 1);
    const first = (await api.book(event, 'emma')).json();
    const waiting = (await api.book(event, 'liam')).json();
    const entries = await audit(api, `?resourceId=${first.id}`);
    expect(entries[0]?.action).toBe('booking.create');
    expect(entries[0]?.actorId).toBe(uid('emma'));
    expect(entries[0]?.patch).toEqual([{ op: 'add', path: '', value: first }]);
    await api.post(`${ORG_PATH}/bookings/${first.id}/cancel`, {
      user: 'emma',
      headers: { traceparent: TRACEPARENT },
    });
    const promoted = (await audit(api, `?resourceId=${waiting.id}`))[0] as Json;
    expect(promoted.action).toBe('booking.promote');
    expect(promoted.actorId).toBeNull();
    expect(promoted.traceId).toBe(TRACE);
    const cancel = (await audit(api, `?resourceId=${first.id}`))[0] as Json;
    expect(cancel.action).toBe('booking.cancel');
    expect(cancel.traceId).toBe(TRACE);
    expect(jsonpatch.apply(first, cancel.patch).status).toBe('cancelled');
  });

  it('test_audit_actions_filters_and_access', async () => {
    const { api } = suite;
    const event = await newEvent(api, 3);
    const tag = (await api.get(`${ORG_PATH}/events/${event}`, { user: 'ava' })).header('ETag') as string;
    await api.patch(`${ORG_PATH}/events/${event}`, {
      user: 'ava',
      headers: { 'If-Match': tag },
      json: { title: 'Renamed' },
    });
    const actions = (await audit(api, `?resourceType=event&resourceId=${event}`)).map((e) => e.action);
    expect(actions).toEqual(['event.update', 'event.publish', 'event.create']);
    const update = (await audit(api, `?resourceId=${event}`))[0] as Json;
    expect(update.patch).toContainEqual({ op: 'replace', path: '/title', value: 'Renamed' });
    problem(await api.get(`${ORG_PATH}/audit`, { user: 'noah' }), 403, 'forbidden');
    problem(
      await api.get(`${ORG_PATH}/audit?resourceType=planet`, { user: 'ava' }),
      400,
      'malformed-request',
    );
    problem(await api.get(`${ORG_PATH}/audit?resourceId=1`, { user: 'ava' }), 400, 'malformed-request');
    expect((await api.get(`/api/v1/orgs/${ATENEO}/audit`, { user: 'lucia' })).json().data).toEqual([]);
  });

  it('test_auth_is_not_audited_and_event_cancel_audits_each_booking', async () => {
    const { api } = suite;
    await api.post('/api/v1/auth/register', {
      json: { email: 'z@aforo.example', password: 'long-enough-pass', displayName: 'Z' },
    });
    expect(await audit(api)).toEqual([]);
    const event = await newEvent(api, 3);
    await api.book(event, 'emma');
    await api.book(event, 'liam');
    await api.post(`${ORG_PATH}/events/${event}/cancel`, { user: 'ava' });
    const actions = (await audit(api)).map((e) => e.action);
    expect(actions.slice(0, 3)).toEqual(['event.cancel', 'booking.cancel', 'booking.cancel']);
  });

  it('test_csv_export', async () => {
    const { api } = suite;
    const path = `${ORG_PATH}/events/${EV.northwindOpen}/bookings.csv`;
    problem(await api.get(path, { user: 'emma' }), 403, 'forbidden');
    const response = await api.get(path, { user: 'noah' });
    expect(response.status).toBe(200);
    expect(response.header('content-type')).toBe('text/csv; charset=utf-8');
    expect(response.header('Content-Disposition')).toBe(
      `attachment; filename="attendees-${EV.northwindOpen}.csv"`,
    );
    expect(
      response.text.startsWith('bookingId,displayName,email,seats,status,createdAt,checkedInAt\r\n'),
    ).toBe(true);
    const rows = parseCsv(response.text);
    expect(rows).toHaveLength(6); // header + 5 confirmed bookings, cancelled excluded
    const eve = rows.find((r) => r[0] === bookingId(api, 'northwindOpen', 'eve')) as string[];
    expect(eve[1]).toBe('\'=HYPERLINK("http://evil.example")');
    const created = rows.slice(1).map((r) => r[5] as string);
    expect(created).toEqual([...created].sort());
  });

  it('test_csv_includes_checked_in_with_timestamp', async () => {
    const { api } = suite;
    const rows = parseCsv(
      (await api.get(`${ORG_PATH}/events/${EV.northwindFinished}/bookings.csv`, { user: 'ava' })).text,
    );
    const statuses = new Set(rows.slice(1).map((r) => r[4]));
    expect(statuses).toEqual(new Set(['confirmed', 'checked_in']));
    expect(
      rows
        .slice(1)
        .filter((r) => r[4] === 'checked_in')
        .every((r) => Boolean(r[6])),
    ).toBe(true);
  });

  it('test_calendar_feed', async () => {
    const { api } = suite;
    problem(await api.post(`${ORG_PATH}/calendar-tokens`, { user: 'noah' }), 403, 'forbidden');
    const created = await api.post(`${ORG_PATH}/calendar-tokens`, { user: 'ava' });
    expect(created.status).toBe(201);
    const token = created.json();
    const feed = await api.get(token.url);
    expect(feed.status).toBe(200);
    expect(feed.header('content-type')).toBe('text/calendar; charset=utf-8');
    const text = feed.text;
    expect(text.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(text.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(text).toContain(`UID:${EV.northwindOpen}@aforo`);
    expect(text).toContain(`UID:${EV.northwindFinished}@aforo`);
    expect(text).not.toContain(`UID:${EV.northwindDraft}@aforo`);
    expect(text).not.toContain(`UID:${EV.northwindCancelled}@aforo`);
    // Spec 1.1 (#15): northwindOpen starts 2027-03-12T14:00Z, written in UTC.
    expect(text).toContain('DTSTART:20270312T140000Z');
    expect(text).not.toContain('TZID');
    expect(text).not.toContain('BEGIN:VTIMEZONE');
    expect(text.split('\r\n').every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
  });

  it('test_calendar_token_rejections', async () => {
    const { api } = suite;
    const token = (await api.post(`${ORG_PATH}/calendar-tokens`, { user: 'ava' })).json();
    const base = `${ORG_PATH}/calendar.ics`;
    problem(await api.get(base), 404, 'not-found');
    problem(await api.get(`${base}?token=${token.token.slice(0, -3)}abc`), 404, 'not-found');
    problem(await api.get(`/api/v1/orgs/${ATENEO}/calendar.ics?token=${token.token}`), 404, 'not-found');
    problem(
      await api.delete(`${ORG_PATH}/calendar-tokens/${randomUUID()}`, { user: 'ava' }),
      404,
      'not-found',
    );
    problem(await api.delete(`${ORG_PATH}/calendar-tokens/${token.id}`, { user: 'noah' }), 403, 'forbidden');
    expect((await api.delete(`${ORG_PATH}/calendar-tokens/${token.id}`, { user: 'ava' })).status).toBe(204);
    problem(await api.get(token.url), 404, 'not-found');
    expect((await api.delete(`${ORG_PATH}/calendar-tokens/${token.id}`, { user: 'ava' })).status).toBe(204);
    const actions = (await audit(api, '?resourceType=calendar_token')).map((e) => e.action);
    expect(actions).toEqual(['calendar_token.revoke', 'calendar_token.create']);
  });
});
