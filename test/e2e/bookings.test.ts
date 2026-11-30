/** Port of test_bookings.py: RN-01..RN-08 and RN-10 through the HTTP adapter. */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Context } from '../../src/application/ports';
import { operations } from '../../src/http/adapter';
import {
  type Api,
  bookingId,
  EV,
  FX,
  formatTs,
  hours,
  type Json,
  minutes,
  NOW,
  newEvent,
  ORG,
  ORG_PATH,
  plus,
  problem,
  uid,
  useApi,
} from '../support/harness';

/** Oracle `_process`: runs one operation through the adapter without the HTTP layer. */
function processOperation(
  api: Api,
  method: string,
  pathTemplate: string,
  user: string,
  body: Uint8Array,
  headers: Record<string, string>,
  path: Record<string, string>,
) {
  const op = operations().find((o) => o.method === method && o.path === pathTemplate);
  if (!op) throw new Error(`no operation ${method} ${pathTemplate}`);
  const token = api.oracle.issuer.issue(user, api.oracle.now());
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const ctx = new Context({
    traceId: `${'0'.repeat(31)}1`,
    headers: { authorization: `Bearer ${token}`, ...lower },
  });
  return api.runtime.adapter.processOperation(op, ctx, body, path);
}

describe('bookings', () => {
  const suite = useApi();

  it('test_book_confirmed_then_waitlisted_then_full', async () => {
    const { api } = suite;
    const event = await newEvent(api, 2); // waitlist cap = 1 seat
    const first = await api.book(event, 'emma', 2);
    expect(first.status).toBe(201);
    const body = first.json();
    expect(body.status).toBe('confirmed');
    expect(body.waitlistPosition).toBeNull();
    expect(first.header('Location')).toBe(`${ORG_PATH}/bookings/${body.id}`);
    const second = await api.book(event, 'liam', 1);
    expect(second.json().status).toBe('waitlisted');
    expect(second.json().waitlistPosition).toBe(1);
    problem(await api.book(event, 'sofia', 1), 409, 'event-full');
  });

  it('test_rn01_only_published_future_events', async () => {
    const { api } = suite;
    problem(await api.book('northwindDraft', 'emma'), 404, 'not-found');
    problem(await api.book('northwindDraft', 'noah'), 409, 'event-not-bookable');
    problem(await api.book('northwindCancelled', 'emma'), 409, 'event-not-bookable');
    problem(await api.book('northwindFinished', 'emma'), 409, 'event-not-bookable');
    const started = await newEvent(api, 5, true, { startInMs: hours(1) });
    api.setNow(plus(NOW, hours(1)));
    problem(await api.book(started, 'emma'), 409, 'event-not-bookable');
  });

  it('test_rn02_one_active_booking_per_event', async () => {
    const { api } = suite;
    problem(await api.book('northwindOpen', 'eve'), 409, 'booking-exists');
    const event = await newEvent(api, 5);
    const created = (await api.book(event, 'emma')).json();
    problem(await api.book(event, 'emma'), 409, 'booking-exists');
    await api.post(`${ORG_PATH}/bookings/${created.id}/cancel`, { user: 'emma' });
    expect((await api.book(event, 'emma')).status).toBe(201);
  });

  it('test_rn02_checked_in_counts_as_active', async () => {
    const { api } = suite;
    const event = await newEvent(api, 5, true, { startInMs: hours(1), window: 0 });
    const created = (await api.book(event, 'emma')).json();
    api.setNow(plus(NOW, minutes(40)));
    expect((await api.post(`${ORG_PATH}/bookings/${created.id}/check-in`, { user: 'noah' })).status).toBe(
      200,
    );
    api.setNow(plus(NOW, minutes(10)));
    problem(await api.book(event, 'emma'), 409, 'booking-exists');
  });

  it('test_rn03_waitlist_cap_in_seats', async () => {
    const { api } = suite;
    problem(await api.book('northwindFull', 'emma'), 409, 'event-full');
    problem(await api.book('northwindWaitlist', 'sofia', 2), 409, 'event-full');
    const ok = await api.book('northwindWaitlist', 'sofia', 1);
    expect(ok.json().status).toBe('waitlisted');
    expect(ok.json().waitlistPosition).toBe(3);
  });

  it('test_rn03_seats_validation', async () => {
    const { api } = suite;
    const key = { 'Idempotency-Key': randomUUID() };
    for (const body of [{ seats: 0 }, { seats: 7 }, { seats: '2' }, {}, { seats: 1, x: 1 }]) {
      const response = await api.post(`${ORG_PATH}/events/${EV.northwindOpen}/bookings`, {
        user: 'emma',
        headers: key,
        json: body,
      });
      problem(response, 422, 'validation-failed');
    }
  });

  it('test_rn05_idempotency_key_required', async () => {
    const { api } = suite;
    const path = `${ORG_PATH}/events/${EV.northwindOpen}/bookings`;
    problem(await api.post(path, { user: 'emma', json: { seats: 1 } }), 400, 'idempotency-key-required');
    problem(
      await api.post(path, { user: 'emma', headers: { 'Idempotency-Key': 'nope' }, json: { seats: 1 } }),
      400,
      'idempotency-key-required',
    );
    problem(
      await api.post(path, {
        user: 'emma',
        headers: { 'Idempotency-Key': randomUUID() },
        content: Buffer.from('{'),
      }),
      400,
      'malformed-request',
    );
  });

  it('test_rn05_replay_and_mismatch', async () => {
    const { api } = suite;
    const key = randomUUID();
    const first = await api.book('northwindOpen', 'emma', 2, key);
    expect(first.status).toBe(201);
    expect(first.hasHeader('Idempotency-Replayed')).toBe(false);
    const replay = await api.book('northwindOpen', 'emma', 2, key);
    expect(replay.status).toBe(201);
    expect(replay.header('Idempotency-Replayed')).toBe('true');
    expect(replay.json()).toEqual(first.json());
    expect(replay.header('Location')).toBe(first.header('Location'));
    expect(
      api.oracle.store.eventBookings(EV.northwindOpen).filter((b) => b.user_id === uid('emma')),
    ).toHaveLength(1);
    problem(await api.book('northwindOpen', 'emma', 3, key), 422, 'idempotency-mismatch');
    const otherUser = await api.book('northwindOpen', 'liam', 2, key);
    problem(otherUser, 409, 'booking-exists');
  });

  it('test_rn05_records_409_but_not_422', async () => {
    const { api } = suite;
    const key = randomUUID();
    const full = await api.book('northwindFull', 'emma', 1, key);
    problem(full, 409, 'event-full');
    const replay = await api.book('northwindFull', 'emma', 1, key);
    expect(replay.status).toBe(409);
    expect(replay.header('Idempotency-Replayed')).toBe('true');
    expect(replay.json()).toEqual(full.json());
    const key2 = randomUUID();
    const path = `${ORG_PATH}/events/${EV.northwindOpen}/bookings`;
    const bad = await api.post(path, {
      user: 'emma',
      headers: { 'Idempotency-Key': key2 },
      json: { seats: 9 },
    });
    problem(bad, 422, 'validation-failed');
    expect((await api.book('northwindOpen', 'emma', 1, key2)).status).toBe(201);
  });

  it('test_rn05_key_is_scoped_per_user_and_expires', async () => {
    const { api } = suite;
    const key = randomUUID();
    const event = await newEvent(api, 5);
    expect((await api.book(event, 'emma', 1, key)).status).toBe(201);
    expect((await api.book(event, 'liam', 1, key)).status).toBe(201);
    api.setNow(plus(NOW, hours(25)));
    problem(await api.book(event, 'emma', 2, key), 409, 'booking-exists');
  });

  it('test_rn04_concurrent_bookings_never_oversell', async () => {
    const { api } = suite;
    const event = await newEvent(api, 50);
    const created = await api.post('/__test__/users', {
      json: { orgId: ORG, count: 300, emailPrefix: 'race' },
    });
    const users: string[] = created.json().users.map((u: Json) => u.id);
    const replies = await Promise.all(
      users.map((userId) =>
        processOperation(
          api,
          'POST',
          '/api/v1/orgs/{orgId}/events/{eventId}/bookings',
          userId,
          Buffer.from('{"seats":1}'),
          { 'Idempotency-Key': randomUUID() },
          { orgId: ORG, eventId: event },
        ),
      ),
    );
    const results = replies.map((r) => r.status);
    expect(results.filter((s) => s === 201)).toHaveLength(75);
    expect(results.filter((s) => s === 409)).toHaveLength(225);
    const availability = (await api.get(`${ORG_PATH}/events/${event}/availability`, { user: 'ava' })).json();
    expect(availability.seatsTaken).toBe(50);
    expect(availability.waitlistTaken).toBe(25);
  });

  it('test_rn05_concurrent_same_key_creates_one_booking', async () => {
    const { api } = suite;
    const event = await newEvent(api, 10);
    const key = randomUUID();
    const replies = await Promise.all(
      Array.from({ length: 20 }, () =>
        processOperation(
          api,
          'POST',
          '/api/v1/orgs/{orgId}/events/{eventId}/bookings',
          uid('emma'),
          Buffer.from('{"seats":2}'),
          { 'Idempotency-Key': key },
          { orgId: ORG, eventId: event },
        ),
      ),
    );
    expect(replies.map((r) => r.status)).toEqual(Array(20).fill(201));
    expect(replies.filter((r) => (r.headers['Idempotency-Replayed'] ?? '') === 'true')).toHaveLength(19);
    expect(api.oracle.store.eventBookings(event)).toHaveLength(1);
  });

  it('test_rn06_promotion_is_fifo_and_skips_what_does_not_fit', async () => {
    const { api } = suite;
    const event = await newEvent(api, 4); // waitlist cap 2 seats
    const holder = (await api.book(event, 'emma', 3)).json();
    await api.book(event, 'liam', 1);
    const big = await api.book(event, 'sofia', 2);
    expect(big.json().status).toBe('waitlisted');
    const small = await api.book(event, 'eve', 1);
    problem(small, 409, 'event-full'); // waitlist cap reached (2 seats)
    const cancelled = await api.post(`${ORG_PATH}/bookings/${holder.id}/cancel`, { user: 'emma' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.json().status).toBe('cancelled');
    const promoted = (await api.get(`${ORG_PATH}/bookings/${big.json().id}`, { user: 'sofia' })).json();
    expect(promoted.status).toBe('confirmed');
    expect(promoted.waitlistPosition).toBeNull();
  });

  it('test_rn06_larger_head_does_not_block_smaller_ones', async () => {
    const { api } = suite;
    const event = await newEvent(api, 6); // waitlist cap 3
    const a = (await api.book(event, 'emma', 5)).json();
    await api.book(event, 'liam', 1);
    const big = (await api.book(event, 'sofia', 2)).json(); // position 1, 2 seats
    const small = (await api.book(event, 'eve', 1)).json(); // position 2, 1 seat
    expect([big.waitlistPosition, small.waitlistPosition]).toEqual([1, 2]);
    // free exactly 1 seat by lowering nothing: cancel liam (1 seat)
    const liam = api.oracle.store.eventBookings(event).find((b) => b.user_id === uid('liam'));
    await api.post(`${ORG_PATH}/bookings/${liam?.id}/cancel`, { user: 'liam' });
    expect((await api.get(`${ORG_PATH}/bookings/${small.id}`, { user: 'eve' })).json().status).toBe(
      'confirmed',
    );
    expect((await api.get(`${ORG_PATH}/bookings/${big.id}`, { user: 'sofia' })).json().status).toBe(
      'waitlisted',
    );
    expect(a.status).toBe('confirmed');
  });

  it('test_rn06_cancelling_waitlisted_shifts_positions_without_promotion', async () => {
    const { api } = suite;
    const olivia = bookingId(api, 'northwindWaitlist', 'olivia');
    const santiago = bookingId(api, 'northwindWaitlist', 'santiago');
    expect(
      (await api.get(`${ORG_PATH}/bookings/${santiago}`, { user: 'santiago' })).json().waitlistPosition,
    ).toBe(2);
    expect((await api.post(`${ORG_PATH}/bookings/${olivia}/cancel`, { user: 'olivia' })).status).toBe(200);
    const after = (await api.get(`${ORG_PATH}/bookings/${santiago}`, { user: 'santiago' })).json();
    expect(after.status).toBe('waitlisted');
    expect(after.waitlistPosition).toBe(1);
    const availability = (
      await api.get(`${ORG_PATH}/events/${EV.northwindWaitlist}/availability`, { user: 'emma' })
    ).json();
    expect(availability.seatsTaken).toBe(10);
    expect(availability.waitlistTaken).toBe(2);
  });

  it('test_rn07_cancellation_rules', async () => {
    const { api } = suite;
    const event = await newEvent(api, 5, true, { startInMs: hours(3), window: 120 });
    const mine = (await api.book(event, 'emma')).json();
    const theirs = (await api.book(event, 'liam')).json();
    problem(await api.post(`${ORG_PATH}/bookings/${theirs.id}/cancel`, { user: 'emma' }), 404, 'not-found');
    api.setNow(plus(NOW, hours(1)));
    problem(
      await api.post(`${ORG_PATH}/bookings/${mine.id}/cancel`, { user: 'emma' }),
      409,
      'cancellation-window-closed',
    );
    const staff = await api.post(`${ORG_PATH}/bookings/${mine.id}/cancel`, { user: 'noah' });
    expect(staff.status).toBe(200);
    expect(staff.json().cancelledAt).toBe(formatTs(plus(NOW, hours(1))));
    problem(
      await api.post(`${ORG_PATH}/bookings/${mine.id}/cancel`, { user: 'ava' }),
      409,
      'invalid-transition',
    );
    problem(await api.post(`${ORG_PATH}/bookings/${randomUUID()}/cancel`, { user: 'ava' }), 404, 'not-found');
  });

  it('test_rn07_window_boundary_is_exclusive', async () => {
    const { api } = suite;
    const event = await newEvent(api, 5, true, { startInMs: hours(3), window: 120 });
    const mine = (await api.book(event, 'emma')).json();
    api.setNow(plus(NOW, hours(1))); // exactly start - 120 min
    problem(
      await api.post(`${ORG_PATH}/bookings/${mine.id}/cancel`, { user: 'emma' }),
      409,
      'cancellation-window-closed',
    );
    api.setNow(plus(NOW, minutes(59)));
    expect((await api.post(`${ORG_PATH}/bookings/${mine.id}/cancel`, { user: 'emma' })).status).toBe(200);
  });

  it('test_rn08_check_in_rules', async () => {
    const { api } = suite;
    const event = await newEvent(api, 5, true, { startInMs: hours(1) });
    const booking = (await api.book(event, 'emma')).json();
    const waiting = await newEvent(api, 1);
    const path = `${ORG_PATH}/bookings/${booking.id}/check-in`;
    problem(await api.post(path, { user: 'emma' }), 403, 'forbidden');
    problem(await api.post(path, { user: 'liam' }), 404, 'not-found');
    problem(await api.post(path, { user: 'noah' }), 409, 'check-in-window-closed'); // 60 min before start
    api.setNow(plus(NOW, minutes(30)));
    const checked = await api.post(path, { user: 'noah' });
    expect(checked.status).toBe(200);
    expect(checked.json().status).toBe('checked_in');
    problem(await api.post(path, { user: 'noah' }), 409, 'invalid-transition');
    api.setNow(plus(NOW, hours(3) + minutes(1)));
    const late = (await api.book(waiting, 'liam')).json();
    problem(
      await api.post(`${ORG_PATH}/bookings/${late.id}/check-in`, { user: 'ava' }),
      409,
      'check-in-window-closed',
    );
  });

  it('test_rn08_cancelled_and_waitlisted_cannot_check_in', async () => {
    const { api } = suite;
    const olivia = bookingId(api, 'northwindWaitlist', 'olivia');
    problem(
      await api.post(`${ORG_PATH}/bookings/${olivia}/check-in`, { user: 'noah' }),
      409,
      'invalid-transition',
    );
  });

  it('test_rn10_cancel_event_cancels_active_bookings', async () => {
    const { api } = suite;
    const eventId = EV.northwindWaitlist;
    const response = await api.post(`${ORG_PATH}/events/${eventId}/cancel`, { user: 'ava' });
    expect(response.status).toBe(200);
    expect(response.json().status).toBe('cancelled');
    const statuses = new Set(api.oracle.store.eventBookings(eventId).map((b) => b.status));
    expect(statuses).toEqual(new Set(['cancelled']));
    problem(
      await api.post(`${ORG_PATH}/events/${eventId}/cancel`, { user: 'ava' }),
      409,
      'invalid-transition',
    );
    problem(
      await api.post(`${ORG_PATH}/events/${EV.northwindOpen}/cancel`, { user: 'noah' }),
      403,
      'forbidden',
    );
  });

  it('test_rn10_checked_in_bookings_are_left_alone', async () => {
    const { api } = suite;
    const event = await newEvent(api, 5, true, { startInMs: hours(1) });
    const b = (await api.book(event, 'emma')).json();
    await api.book(event, 'liam');
    api.setNow(plus(NOW, minutes(45)));
    await api.post(`${ORG_PATH}/bookings/${b.id}/check-in`, { user: 'noah' });
    await api.post(`${ORG_PATH}/events/${event}/cancel`, { user: 'ava' });
    const statuses = api.oracle.store
      .eventBookings(event)
      .map((x) => x.status)
      .sort();
    expect(statuses).toEqual(['cancelled', 'checked_in']);
  });

  it('test_booking_visibility', async () => {
    const { api } = suite;
    const mine = bookingId(api, 'northwindOpen', 'eve');
    expect((await api.get(`${ORG_PATH}/bookings/${mine}`, { user: 'eve' })).status).toBe(200);
    expect((await api.get(`${ORG_PATH}/bookings/${mine}`, { user: 'noah' })).status).toBe(200);
    problem(await api.get(`${ORG_PATH}/bookings/${mine}`, { user: 'emma' }), 404, 'not-found');
    problem(
      await api.get(`/api/v1/orgs/${FX.orgs['ateneo-andino']}/bookings/${mine}`, { user: 'emma' }),
      404,
      'not-found',
    );
  });

  it('test_list_event_bookings_and_my_bookings', async () => {
    const { api } = suite;
    const path = `${ORG_PATH}/events/${EV.northwindWaitlist}/bookings`;
    problem(await api.get(path, { user: 'emma' }), 403, 'forbidden');
    const listed = (await api.get(`${path}?status=waitlisted`, { user: 'noah' })).json().data;
    expect(listed.map((b: Json) => b.waitlistPosition)).toEqual([1, 2]);
    problem(await api.get(`${path}?status=bogus`, { user: 'noah' }), 400, 'malformed-request');
    problem(
      await api.get(`${ORG_PATH}/events/${EV.northwindDraft}/bookings`, { user: 'emma' }),
      404,
      'not-found',
    );
    const event = await newEvent(api, 5);
    await api.book(event, 'emma');
    const mine = (await api.get(`${ORG_PATH}/me/bookings`, { user: 'emma' })).json().data;
    expect(mine[0].eventId).toBe(event);
    const created: string[] = mine.map((b: Json) => b.createdAt);
    expect(created).toEqual([...created].sort().reverse());
    const only = (await api.get(`${ORG_PATH}/me/bookings?status=cancelled`, { user: 'emma' })).json().data;
    expect(only.every((b: Json) => b.status === 'cancelled')).toBe(true);
  });
});
