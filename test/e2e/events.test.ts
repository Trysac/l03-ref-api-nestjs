/** Port of test_events.py: visibility, filters, pagination, ETags (RN-09), publish, availability. */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  type Api,
  ATENEO,
  days,
  EV,
  FX,
  formatTs,
  hours,
  type Json,
  NOW,
  newEvent,
  ORG,
  ORG_PATH,
  plus,
  problem,
  useApi,
  VENUE,
} from '../support/harness';

const event = (api: Api, key: string, user = 'ava') =>
  api.get(`${ORG_PATH}/events/${EV[key] ?? key}`, { user });

async function allIds(api: Api, user: string): Promise<string[]> {
  const ids: string[] = [];
  let url = `${ORG_PATH}/events?limit=7`;
  for (;;) {
    const page = (await api.get(url, { user })).json();
    ids.push(...page.data.map((e: Json) => e.id));
    if (page.nextCursor === null) return ids;
    url = `${ORG_PATH}/events?limit=7&cursor=${page.nextCursor}`;
  }
}

describe('events', () => {
  const suite = useApi();

  it('test_members_do_not_see_drafts', async () => {
    const { api } = suite;
    problem(await event(api, 'northwindDraft', 'emma'), 404, 'not-found');
    const draft = await event(api, 'northwindDraft', 'noah');
    expect(draft.status).toBe(200);
    expect(draft.json().status).toBe('draft');
    const memberIds = await allIds(api, 'emma');
    const staffIds = await allIds(api, 'noah');
    expect(memberIds).not.toContain(EV.northwindDraft);
    expect(staffIds).toContain(EV.northwindDraft);
    const drafts = [...api.oracle.store.events.values()].filter(
      (e) => e.org_id === ORG && e.status === 'draft',
    );
    expect(staffIds.length - memberIds.length).toBe(drafts.length);
  });

  it('test_events_sorted_by_start_then_creation_and_paginated', async () => {
    const { api } = suite;
    const ids = await allIds(api, 'noah');
    const events = ids.map((i) => api.oracle.store.events.get(i));
    const keys = events.map((e) => [e?.start.getTime() as number, e?.seq as number]);
    const sorted = [...keys].sort(
      (a, b) => (a[0] as number) - (b[0] as number) || (a[1] as number) - (b[1] as number),
    );
    expect(keys).toEqual(sorted);
    expect(ids.length).toBe(new Set(ids).size);
  });

  it('test_finished_is_derived', async () => {
    const { api } = suite;
    expect((await event(api, 'northwindFinished')).json().status).toBe('finished');
    const finished = (await api.get(`${ORG_PATH}/events?status=finished&limit=100`, { user: 'emma' })).json()
      .data;
    expect(finished.length).toBeGreaterThan(0);
    expect(finished.every((e: Json) => e.status === 'finished')).toBe(true);
    const published = (
      await api.get(`${ORG_PATH}/events?status=published&limit=100`, { user: 'emma' })
    ).json();
    expect(published.data.every((e: Json) => e.status === 'published')).toBe(true);
  });

  it('test_event_filters', async () => {
    const { api } = suite;
    const detail = FX.eventDetails.northwindOpen;
    const exact = await api.get(
      `${ORG_PATH}/events?from=${detail.start}&to=${formatTs(plus(NOW, days(11) + hours(3)))}`,
      { user: 'emma' },
    );
    expect(exact.json().data.map((e: Json) => e.id)).toContain(EV.northwindOpen);
    expect(exact.json().data.every((e: Json) => e.start >= detail.start)).toBe(true);
    const lab = FX.venues['nw-lab'];
    const byVenue = (await api.get(`${ORG_PATH}/events?venueId=${lab}&limit=100`, { user: 'emma' })).json()
      .data;
    expect(byVenue.length).toBeGreaterThan(0);
    expect(byVenue.every((e: Json) => e.venueId === lab)).toBe(true);
    const title = api.oracle.store.events.get(EV.northwindOpen)?.title as string;
    const found = (
      await api.get(`${ORG_PATH}/events?q=${title.slice(2, 8).toUpperCase()}&limit=100`, { user: 'emma' })
    ).json();
    expect(found.data.map((e: Json) => e.id)).toContain(EV.northwindOpen);
  });

  it('test_invalid_query_parameters_are_400', async () => {
    const { api } = suite;
    for (const query of [
      'limit=0',
      'limit=101',
      'limit=x',
      'from=yesterday',
      'venueId=nope',
      'status=open',
      'cursor=forged.cursor',
      `q=${'x'.repeat(101)}`,
    ]) {
      problem(
        await api.get(`${ORG_PATH}/events?${query}`, { user: 'emma' }),
        400,
        query.startsWith('cursor') ? 'invalid-cursor' : 'malformed-request',
      );
    }
  });

  it('test_cursor_is_signed_and_bound_to_its_query', async () => {
    const { api } = suite;
    const page = (await api.get(`${ORG_PATH}/events?limit=2`, { user: 'emma' })).json();
    const cursor: string = page.nextCursor;
    const [body, mac] = cursor.split('.') as [string, string];
    const tampered = `${body.slice(0, -2)}${body.slice(-2) !== 'AA' ? 'AA' : 'BB'}.${mac}`;
    problem(
      await api.get(`${ORG_PATH}/events?limit=2&cursor=${tampered}`, { user: 'emma' }),
      400,
      'invalid-cursor',
    );
    problem(
      await api.get(`${ORG_PATH}/venues?limit=2&cursor=${cursor}`, { user: 'emma' }),
      400,
      'invalid-cursor',
    );
    problem(
      await api.get(`${ORG_PATH}/events?limit=2&status=published&cursor=${cursor}`, { user: 'emma' }),
      400,
      'invalid-cursor',
    );
    const second = (await api.get(`${ORG_PATH}/events?limit=2&cursor=${cursor}`, { user: 'emma' })).json();
    const first = new Set(page.data.map((e: Json) => e.id));
    expect(second.data.some((e: Json) => first.has(e.id))).toBe(false);
  });

  it('test_create_event_rules', async () => {
    const { api } = suite;
    const start = plus(NOW, days(3));
    const body = {
      venueId: VENUE,
      title: 'Talk',
      start: formatTs(start),
      end: formatTs(plus(start, hours(1))),
      capacity: 10,
    };
    const created = await api.post(`${ORG_PATH}/events`, { user: 'ava', json: body });
    expect(created.status).toBe(201);
    const made = created.json();
    expect(made.status).toBe('draft');
    expect(made.version).toBe(1);
    expect(made.cancellationWindowMinutes).toBe(120);
    expect(made.waitlistEnabled).toBe(false);
    expect((created.header('ETag') as string).startsWith('"')).toBe(true);
    expect(created.header('Location')).toBe(`${ORG_PATH}/events/${made.id}`);
    problem(await api.post(`${ORG_PATH}/events`, { user: 'noah', json: body }), 403, 'forbidden');
    problem(await api.post(`${ORG_PATH}/events`, { user: 'emma', json: body }), 403, 'forbidden');
    const past = { ...body, start: formatTs(plus(NOW, -hours(1))) };
    expect(
      problem(await api.post(`${ORG_PATH}/events`, { user: 'ava', json: past }), 422, 'validation-failed')
        .errors[0].field,
    ).toBe('/start');
    const reversed = { ...body, end: body.start };
    problem(await api.post(`${ORG_PATH}/events`, { user: 'ava', json: reversed }), 422, 'validation-failed');
    const foreign = { ...body, venueId: FX.venues['aa-sala'] };
    problem(await api.post(`${ORG_PATH}/events`, { user: 'ava', json: foreign }), 422, 'validation-failed');
    problem(
      await api.post(`${ORG_PATH}/events`, { user: 'ava', json: { ...body, start: 'tomorrow' } }),
      422,
      'validation-failed',
    );
    problem(await api.post(`/api/v1/orgs/${ATENEO}/events`, { user: 'ava', json: body }), 404, 'not-found');
  });

  it('test_rn09_if_match_discipline', async () => {
    const { api } = suite;
    const path = `${ORG_PATH}/events/${EV.northwindOpen}`;
    const etag = (await event(api, 'northwindOpen')).header('ETag') as string;
    problem(await api.patch(path, { user: 'ava', json: { title: 'New' } }), 428, 'precondition-required');
    problem(
      await api.patch(path, { user: 'ava', headers: { 'If-Match': '"stale"' }, json: { title: 'New' } }),
      412,
      'precondition-failed',
    );
    problem(
      await api.patch(path, { user: 'noah', headers: { 'If-Match': etag }, json: { title: 'x' } }),
      403,
      'forbidden',
    );
    problem(
      await api.patch(path, { user: 'ava', headers: { 'If-Match': etag }, content: Buffer.from('[') }),
      400,
      'malformed-request',
    );
    problem(
      await api.patch(path, { user: 'ava', headers: { 'If-Match': etag }, json: {} }),
      422,
      'validation-failed',
    );
    const ok = await api.patch(path, {
      user: 'ava',
      headers: { 'If-Match': etag },
      json: { title: 'New title' },
    });
    expect(ok.status).toBe(200);
    expect(ok.json().version).toBe(2);
    expect(ok.header('ETag')).not.toBe(etag);
    problem(
      await api.patch(path, { user: 'ava', headers: { 'If-Match': etag }, json: { title: 'Again' } }),
      412,
      'precondition-failed',
    );
  });

  it('test_rn09_capacity_and_editability', async () => {
    const { api } = suite;
    const path = `${ORG_PATH}/events/${EV.northwindOpen}`;
    const etag = (await event(api, 'northwindOpen')).header('ETag') as string;
    problem(
      await api.patch(path, { user: 'ava', headers: { 'If-Match': etag }, json: { capacity: 11 } }),
      409,
      'capacity-below-taken',
    );
    const ok = await api.patch(path, { user: 'ava', headers: { 'If-Match': etag }, json: { capacity: 12 } });
    expect(ok.status).toBe(200);
    const badRange = await api.patch(path, {
      user: 'ava',
      headers: { 'If-Match': ok.header('ETag') as string },
      json: { end: '2027-03-12T13:00:00Z' },
    });
    problem(badRange, 422, 'validation-failed');
    for (const key of ['northwindCancelled', 'northwindFinished']) {
      const tag = (await event(api, key)).header('ETag') as string;
      problem(
        await api.patch(`${ORG_PATH}/events/${EV[key]}`, {
          user: 'ava',
          headers: { 'If-Match': tag },
          json: { title: 'x' },
        }),
        409,
        'event-not-editable',
      );
    }
  });

  it('test_raising_capacity_promotes_waitlist', async () => {
    const { api } = suite;
    const path = `${ORG_PATH}/events/${EV.northwindWaitlist}`;
    const etag = (await event(api, 'northwindWaitlist')).header('ETag') as string;
    const response = await api.patch(path, {
      user: 'ava',
      headers: { 'If-Match': etag },
      json: { capacity: 12 },
    });
    expect(response.status).toBe(200);
    const availability = (await api.get(`${path}/availability`, { user: 'emma' })).json();
    expect(availability.seatsTaken).toBe(12);
    expect(availability.waitlistTaken).toBe(2);
  });

  it('test_publish', async () => {
    const { api } = suite;
    const draft = EV.northwindDraft;
    problem(await api.post(`${ORG_PATH}/events/${draft}/publish`, { user: 'noah' }), 403, 'forbidden');
    const ok = await api.post(`${ORG_PATH}/events/${draft}/publish`, { user: 'ava' });
    expect(ok.status).toBe(200);
    expect(ok.json().status).toBe('published');
    problem(
      await api.post(`${ORG_PATH}/events/${draft}/publish`, { user: 'ava' }),
      409,
      'invalid-transition',
    );
    const late = await newEvent(api, 3, true, { startInMs: hours(1), publish: false });
    api.setNow(plus(NOW, hours(2)));
    problem(await api.post(`${ORG_PATH}/events/${late}/publish`, { user: 'ava' }), 409, 'invalid-transition');
  });

  it('test_availability_etag_and_304', async () => {
    const { api } = suite;
    const path = `${ORG_PATH}/events/${EV.northwindOpen}/availability`;
    const first = await api.get(path, { user: 'emma' });
    const body = first.json();
    expect(body.seatsAvailable).toBe(body.capacity - body.seatsTaken);
    expect(first.header('Cache-Control')).toBe('no-cache');
    const tag = first.header('ETag') as string;
    const cached = await api.get(path, { user: 'emma', headers: { 'If-None-Match': tag } });
    expect(cached.status).toBe(304);
    expect(cached.content.length).toBe(0);
    expect(cached.header('ETag')).toBe(tag);
    await api.book('northwindOpen', 'emma', 1);
    const changed = await api.get(path, { user: 'emma', headers: { 'If-None-Match': tag } });
    expect(changed.status).toBe(200);
    expect(changed.header('ETag')).not.toBe(tag);
    problem(
      await api.get(`${ORG_PATH}/events/${EV.northwindDraft}/availability`, { user: 'emma' }),
      404,
      'not-found',
    );
    problem(
      await api.get(`${ORG_PATH}/events/${randomUUID()}/availability`, { user: 'emma' }),
      404,
      'not-found',
    );
  });

  it('test_waitlist_capacity_is_ceil_half', async () => {
    const { api } = suite;
    const withList = await newEvent(api, 5, true);
    const data = (await api.get(`${ORG_PATH}/events/${withList}/availability`, { user: 'emma' })).json();
    expect(data.waitlistCapacity).toBe(3);
    const off = await newEvent(api, 5, false);
    expect(
      (await api.get(`${ORG_PATH}/events/${off}/availability`, { user: 'emma' })).json().waitlistCapacity,
    ).toBe(0);
  });
});
