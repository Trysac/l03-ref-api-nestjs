/** Port of test_domain.py: pure domain rules, helpers and a property test of the booking invariant (RN-03/04/06). */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { newId } from '../../src/application/ids';
import { Body, Context } from '../../src/application/ports';
import * as csvexport from '../../src/domain/csvexport';
import * as ical from '../../src/domain/ical';
import * as jsonpatch from '../../src/domain/jsonpatch';
import type { BookingStatus } from '../../src/domain/model';
import * as rules from '../../src/domain/rules';
import { formatTimestamp, isRfc3339, parseTimestamp } from '../../src/domain/timeutil';
import * as timezones from '../../src/domain/timezones';
import { hmacSignature, SecretBox, Signer } from '../../src/infrastructure/security';
import { hours, minutes, NOW, newEvent, ORG, plus, useApi } from '../support/harness';

const utc = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(Date.UTC(y, mo - 1, d, h, mi));

describe('domain', () => {
  it('test_waitlist_capacity_and_decision', () => {
    expect(rules.waitlistCapacity(5, true)).toBe(3);
    expect(rules.waitlistCapacity(50, true)).toBe(25);
    expect(rules.waitlistCapacity(5, false)).toBe(0);
    const kw = { capacity: 4, waitlistEnabled: true };
    expect(rules.decideBooking({ ...kw, seatsTaken: 2, waitlistTaken: 0, seats: 2 })).toBe('confirmed');
    expect(rules.decideBooking({ ...kw, seatsTaken: 3, waitlistTaken: 0, seats: 2 })).toBe('waitlisted');
    expect(rules.decideBooking({ ...kw, seatsTaken: 4, waitlistTaken: 1, seats: 2 })).toBeNull();
    expect(
      rules.decideBooking({ capacity: 4, waitlistEnabled: false, seatsTaken: 4, waitlistTaken: 0, seats: 1 }),
    ).toBeNull();
  });

  it('test_select_promotions', () => {
    const queue: Array<[string, number]> = [
      ['a', 3],
      ['b', 1],
      ['c', 2],
      ['d', 1],
    ];
    expect(rules.selectPromotions(2, queue)).toEqual(['b', 'd']);
    expect(rules.selectPromotions(4, queue)).toEqual(['a', 'b']);
    expect(rules.selectPromotions(0, queue)).toEqual([]);
  });

  it('test_windows', () => {
    const start = plus(NOW, hours(2));
    expect(rules.memberCancellationOpen(plus(NOW, -1000), start, 120)).toBe(true);
    expect(rules.memberCancellationOpen(NOW, start, 120)).toBe(false);
    expect(rules.checkInOpen(plus(start, -minutes(30)), start, plus(start, hours(1)))).toBe(true);
    expect(rules.checkInOpen(plus(start, -minutes(31)), start, start)).toBe(false);
    expect(rules.wireEventStatus('published', NOW, NOW)).toBe('finished');
    expect(rules.wireEventStatus('cancelled', NOW, NOW)).toBe('cancelled');
    expect(
      rules.counters([
        ['confirmed', 2],
        ['checked_in', 1],
        ['waitlisted', 3],
        ['cancelled', 4],
      ]),
    ).toEqual([3, 3]);
  });

  it('test_csv_escaping', () => {
    for (const prefix of ['=', '+', '-', '@', '\t', '\r']) {
      expect(csvexport.escapeCell(`${prefix}x`)).toBe(`'${prefix}x`);
    }
    expect(csvexport.escapeCell('safe')).toBe('safe');
    expect(csvexport.quoteCell('a,"b"')).toBe('"a,""b"""');
    const text = csvexport.renderCsv([['1', '=cmd', 'a@b', '1', 'confirmed', 't', '']]);
    expect(text.endsWith("1,'=cmd,a@b,1,confirmed,t,\r\n")).toBe(true);
  });

  it('test_jsonpatch_roundtrip', () => {
    const old = { a: 1, b: { c: 2, d: 3 }, 'e/f': true, gone: 1 };
    const next = { a: 1, b: { c: 5, x: [1] }, 'e/f': 1, new: null };
    const patch = jsonpatch.diff(old, next);
    expect(jsonpatch.apply(old, patch)).toEqual(next);
    expect(patch).toContainEqual({ op: 'replace', path: '/e~1f', value: 1 });
    expect(jsonpatch.diff(1, 1)).toEqual([]);
    expect(jsonpatch.apply({ a: 1 }, jsonpatch.removalPatch())).toBeNull();
    expect(jsonpatch.apply(null, jsonpatch.creationPatch({ a: 1 }))).toEqual({ a: 1 });
  });

  it('test_timestamps', () => {
    expect(parseTimestamp('2027-03-01T07:00:00-05:00').getTime()).toBe(NOW.getTime());
    expect(formatTimestamp(NOW)).toBe('2027-03-01T12:00:00Z');
    expect(formatTimestamp(plus(NOW, 5))).toBe('2027-03-01T12:00:00.005Z');
    expect(!isRfc3339('2027-03-01') && !isRfc3339('2027-13-01T00:00:00Z')).toBe(true);
    expect(isRfc3339('2027-03-01t12:00:00z')).toBe(true);
  });

  it('test_timezone_fallback_rules', () => {
    const summer = utc(2027, 7, 1, 12);
    const winter = utc(2027, 1, 15, 12);
    const fallback = timezones.FALLBACK as Record<string, (d: Date) => number>;
    const f = (name: string) => fallback[name] as (d: Date) => number;
    expect(f('America/Toronto')(summer)).toBe(-240);
    expect(f('America/Toronto')(winter)).toBe(-300);
    expect(f('Europe/Madrid')(summer)).toBe(120);
    expect(f('Europe/Madrid')(winter)).toBe(60);
    expect(f('America/Lima')(summer)).toBe(-300);
    expect(f('UTC')(summer)).toBe(0);
    // DST boundaries 2027: US 03-14 07:00Z, EU 03-28 01:00Z
    expect(f('America/Toronto')(utc(2027, 3, 14, 7))).toBe(-240);
    expect(f('America/Toronto')(utc(2027, 3, 14, 6, 59))).toBe(-300);
    expect(f('Europe/Madrid')(utc(2027, 3, 28, 1))).toBe(120);
    expect(timezones.lastSunday(2027, 12).getUTCDate()).toBe(26);
    expect(timezones.formatOffset(-300)).toBe('-0500');
    expect(timezones.formatOffset(90)).toBe('+0130');
    expect(timezones.utcOffsetMinutes('America/Lima', summer)).toBe(-300);
    expect([0]).toContain(timezones.utcOffsetMinutes('Nowhere/Land', summer));
    expect(timezones.isValidTimezone('America/Lima')).toBe(true);
    expect(timezones.isValidTimezone('bad zone')).toBe(false);
    expect(timezones.toLocal('America/Lima', summer).getTime()).toBe(utc(2027, 7, 1, 7).getTime());
  });

  it('test_ical_text_and_folding', () => {
    expect(ical.escapeText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
    const long = `SUMMARY:${'é'.repeat(80)}`;
    const lines = ical.fold(long);
    expect(lines.every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
    expect(lines.map((line) => (line.startsWith(' ') ? line.slice(1) : line)).join('')).toBe(long);
    const event: ical.FeedEvent = {
      id: 'id',
      title: 'T',
      description: 'desc',
      start: NOW,
      end: plus(NOW, hours(1)),
      timezone: 'Asia/Tokyo',
      venueName: 'Hall',
      updatedAt: NOW,
    };
    const text = ical.renderCalendar('Org', [event], NOW);
    // Spec 1.1 (#15): UTC times, no TZID, no VTIMEZONE.
    expect(text).toContain('DTSTART:20270301T120000Z');
    expect(text).not.toContain('TZID');
    expect(text).not.toContain('VTIMEZONE');
    expect(text).toContain('DESCRIPTION:desc');
  });

  it('test_security_helpers', () => {
    const signer = new Signer(Buffer.alloc(32, 'k'));
    const token = signer.sign(Buffer.from('payload'));
    expect(Buffer.from(signer.verify(token) as Uint8Array).toString()).toBe('payload');
    expect(signer.verify('no-dot')).toBeNull();
    expect(signer.verify(`${token}x`)).toBeNull();
    const box = new SecretBox(Buffer.from('key'));
    expect(box.open(box.seal('whsec_x'))).toBe('whsec_x');
    const ephemeral = new SecretBox(null);
    expect(ephemeral.open(ephemeral.seal('a'))).toBe('a');
    expect(hmacSignature('s', 1, Buffer.from('{}')).startsWith('t=1,v1=')).toBe(true);
  });

  it('test_ids_are_monotonic_uuid7', () => {
    const ids = Array.from({ length: 5000 }, () => newId());
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(5000);
    expect((ids[0] as string)[14]).toBe('7');
  });

  it('test_body_parsing', () => {
    const noErrors = { errors: () => [] };
    const body = new Body(Buffer.from('{"a": 1}'), noErrors);
    expect(body.json()).toEqual({ a: 1 });
    expect(body.validated('X')).toEqual({ a: 1 });
    expect(new Context({ traceId: 't', headers: { x: '1' } }).header('X')).toBe('1');
  });
});

// ------------------------------------------------------------------ property test

/** Deterministic PRNG (mulberry32): stands in for hypothesis, which has no counterpart installed. */
function prng(seedValue: number): () => number {
  let a = seedValue;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('booking invariant', () => {
  const suite = useApi();

  it('test_booking_invariant_holds_for_any_sequence', async () => {
    const { api } = suite;
    const rand = prng(20270301);
    const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
    for (let example = 0; example < 40; example++) {
      const capacity = int(1, 6);
      const waitlist = rand() < 0.5;
      const sequence: Array<['book' | 'cancel', number, number]> = Array.from({ length: int(1, 40) }, () =>
        rand() < 0.5 ? ['book', int(0, 11), int(1, 3)] : ['cancel', int(0, 11), 0],
      );
      expect((await api.raw('POST', '/__test__/reset')).status).toBe(204);
      api.setNow(NOW);
      const eventId = await newEvent(api, capacity, waitlist);
      const created = await api.post('/__test__/users', {
        json: { orgId: ORG, count: 12, emailPrefix: 'prop' },
      });
      const users: string[] = created.json().users.map((u: { id: string }) => u.id);
      const oracle = api.oracle;
      const event = oracle.store.events.get(eventId);
      if (!event) throw new Error('event missing');
      for (const [action, who, seats] of sequence) {
        const userId = users[who] as string;
        const ctx = new Context({
          traceId: '1'.repeat(32),
          userId,
          headers: { 'idempotency-key': randomUUID() },
        });
        const beforeWaitlist = oracle.store
          .eventBookings(eventId)
          .filter((b) => b.status === 'waitlisted')
          .map((b) => b.id);
        try {
          if (action === 'book') {
            oracle.createBooking(
              ctx,
              ORG,
              eventId,
              new Body(Buffer.from(`{"seats":${seats}}`), api.runtime.validator),
            );
          } else {
            const mine = oracle.store
              .eventBookings(eventId)
              .filter((b) => b.user_id === userId && (b.status === 'confirmed' || b.status === 'waitlisted'));
            if (mine[0]) oracle.cancelBooking(ctx, ORG, mine[0].id);
          }
        } catch (exc) {
          // business rejections only
          expect(['booking-exists', 'event-full']).toContain((exc as { code?: string }).code);
        }
        const rows = oracle.store.eventBookings(eventId);
        const [taken, waiting] = rules.counters(
          rows.map((b) => [b.status, b.seats] as [BookingStatus, number]),
        );
        expect(taken).toBeLessThanOrEqual(event.capacity);
        expect(waiting).toBeLessThanOrEqual(rules.waitlistCapacity(event.capacity, event.waitlist_enabled));
        // FIFO: bookings still waiting keep their relative order
        const after = [...rows]
          .sort((x, y) => x.created_at.getTime() - y.created_at.getTime() || (x.id < y.id ? -1 : 1))
          .filter((b) => b.status === 'waitlisted')
          .map((b) => b.id);
        expect(beforeWaitlist.filter((b) => after.includes(b))).toEqual(
          after.filter((b) => beforeWaitlist.includes(b)),
        );
        // promotion leaves no waitlisted booking that would fit in the free seats
        const free = event.capacity - taken;
        for (const b of after) expect((oracle.store.bookings.get(b)?.seats ?? 0) > free).toBe(true);
      }
    }
  });
});
