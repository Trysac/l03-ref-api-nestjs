/** Port of test_orgs.py: organizations, members, venues, `me` and tenant isolation (RN-11). */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ATENEO, EV, FX, ORG, ORG_PATH, problem, uid, useApi } from '../support/harness';

describe('orgs', () => {
  const suite = useApi();

  it('test_me_lists_memberships', async () => {
    const me = (await suite.api.get('/api/v1/me', { user: 'emma' })).json();
    expect(me.id).toBe(uid('emma'));
    expect(new Set(me.memberships.map((m: { orgId: string }) => m.orgId))).toEqual(
      new Set(Object.values(FX.orgs)),
    );
  });

  it('test_list_and_create_orgs', async () => {
    const { api } = suite;
    const listed = (await api.get('/api/v1/orgs', { user: 'ava' })).json();
    expect(listed.data.map((o: { id: string }) => o.id)).toEqual([ORG]);
    expect(listed.nextCursor).toBeNull();
    const created = await api.post('/api/v1/orgs', { user: 'emma', json: { name: 'Club', slug: 'club' } });
    expect(created.status).toBe(201);
    expect(created.json().locale).toBe('en');
    const orgId = created.json().id;
    expect(created.header('Location')).toBe(`/api/v1/orgs/${orgId}`);
    const member = (await api.get(`/api/v1/orgs/${orgId}/members/${uid('emma')}`, { user: 'emma' })).json();
    expect(member.role).toBe('owner');
    problem(
      await api.post('/api/v1/orgs', { user: 'liam', json: { name: 'X', slug: 'club' } }),
      409,
      'slug-taken',
    );
    problem(
      await api.post('/api/v1/orgs', { user: 'liam', json: { name: 'X', slug: 'Bad Slug' } }),
      422,
      'validation-failed',
    );
  });

  it('test_rn11_other_tenants_are_404', async () => {
    const { api } = suite;
    problem(await api.get(`/api/v1/orgs/${ATENEO}`, { user: 'ava' }), 404, 'not-found');
    problem(
      await api.get(`/api/v1/orgs/${ATENEO}/events/${EV.ateneoOpen}`, { user: 'ava' }),
      404,
      'not-found',
    );
    problem(await api.get(`${ORG_PATH}/events/${EV.ateneoOpen}`, { user: 'ava' }), 404, 'not-found');
    problem(await api.book('ateneoOpen', 'ava', 1, undefined, ATENEO), 404, 'not-found');
    problem(await api.get(`/api/v1/orgs/${randomUUID()}`, { user: 'ava' }), 404, 'not-found');
    problem(await api.get('/api/v1/orgs/not-a-uuid', { user: 'ava' }), 404, 'not-found');
    problem(await api.get(`/api/v1/orgs/${ATENEO}/members`, { user: 'ava' }), 404, 'not-found');
  });

  it('test_members_list_and_read', async () => {
    const { api } = suite;
    problem(await api.get(`${ORG_PATH}/members`, { user: 'emma' }), 403, 'forbidden');
    const page = (await api.get(`${ORG_PATH}/members?limit=100`, { user: 'noah' })).json();
    expect(page.data).toHaveLength(10);
    const own = await api.get(`${ORG_PATH}/members/${uid('emma')}`, { user: 'emma' });
    expect(own.status).toBe(200);
    expect(own.header('ETag')).toBeTruthy();
    problem(await api.get(`${ORG_PATH}/members/${uid('liam')}`, { user: 'emma' }), 403, 'forbidden');
    problem(await api.get(`${ORG_PATH}/members/${uid('lucia')}`, { user: 'noah' }), 404, 'not-found');
  });

  it('test_add_member', async () => {
    // Spec 2.0 (RN-15): no 422 `user_unknown` and no 409 at add time; the invitee accepts.
    const { api } = suite;
    const path = `${ORG_PATH}/members`;
    problem(
      await api.post(path, { user: 'noah', json: { email: 'lucia@aforo.example', role: 'member' } }),
      403,
      'forbidden',
    );
    const ghost = await api.post(path, {
      user: 'ava',
      json: { email: 'ghost@aforo.example', role: 'member' },
    });
    const member = await api.post(path, {
      user: 'ava',
      json: { email: 'emma@aforo.example', role: 'member' },
    });
    expect(ghost.status).toBe(202);
    expect(member.status).toBe(202);
    const added = await api.post(path, {
      user: 'ava',
      json: { email: 'LUCIA@aforo.example', role: 'staff' },
    });
    expect(added.status).toBe(202);
    expect(added.json().role).toBe('staff');
    expect(added.header('Location')).toBe(`${ORG_PATH}/invitations/${added.json().id}`);
    problem(await api.get(`${ORG_PATH}/events/${EV.northwindDraft}`, { user: 'lucia' }), 404, 'not-found');
    const accept = `/api/v1/me/invitations/${added.json().id}/accept`;
    expect((await api.post(accept, { user: 'lucia' })).status).toBe(201);
    expect((await api.get(`${ORG_PATH}/events/${EV.northwindDraft}`, { user: 'lucia' })).status).toBe(200);
  });

  it('test_update_and_remove_member_with_last_owner_guard', async () => {
    const { api } = suite;
    const ava = `${ORG_PATH}/members/${uid('ava')}`;
    let tag = (await api.get(ava, { user: 'ava' })).header('ETag') as string;
    problem(await api.patch(ava, { user: 'ava', json: { role: 'member' } }), 428, 'precondition-required');
    problem(
      await api.patch(ava, { user: 'ava', headers: { 'If-Match': tag }, json: { role: 'member' } }),
      409,
      'last-owner',
    );
    problem(await api.delete(ava, { user: 'ava', headers: { 'If-Match': tag } }), 409, 'last-owner');
    const noah = `${ORG_PATH}/members/${uid('noah')}`;
    const noahTag = (await api.get(noah, { user: 'ava' })).header('ETag') as string;
    const promoted = await api.patch(noah, {
      user: 'ava',
      headers: { 'If-Match': noahTag },
      json: { role: 'owner' },
    });
    expect(promoted.status).toBe(200);
    expect(promoted.json().version).toBe(2);
    tag = (await api.get(ava, { user: 'ava' })).header('ETag') as string;
    expect(
      (await api.patch(ava, { user: 'ava', headers: { 'If-Match': tag }, json: { role: 'staff' } })).status,
    ).toBe(200);
    const emma = `${ORG_PATH}/members/${uid('emma')}`;
    const emmaTag = (await api.get(emma, { user: 'noah' })).header('ETag') as string;
    problem(await api.delete(emma, { user: 'noah' }), 428, 'precondition-required');
    problem(
      await api.delete(emma, { user: 'noah', headers: { 'If-Match': '"x"' } }),
      412,
      'precondition-failed',
    );
    expect((await api.delete(emma, { user: 'noah', headers: { 'If-Match': emmaTag } })).status).toBe(204);
    problem(await api.get(`/api/v1/orgs/${ORG}`, { user: 'emma' }), 404, 'not-found');
    problem(
      await api.patch(emma, { user: 'noah', headers: { 'If-Match': emmaTag }, json: { role: 'staff' } }),
      404,
      'not-found',
    );
  });

  it('test_venues', async () => {
    const { api } = suite;
    const path = `${ORG_PATH}/venues`;
    const listed = (await api.get(path, { user: 'emma' })).json().data;
    expect(new Set(listed.map((v: { id: string }) => v.id))).toEqual(
      new Set([FX.venues['nw-hall'], FX.venues['nw-lab']]),
    );
    const body = { name: 'Annex', timezone: 'Europe/Madrid', address: null };
    problem(await api.post(path, { user: 'noah', json: body }), 403, 'forbidden');
    problem(
      await api.post(path, { user: 'ava', json: { ...body, timezone: 'Not A Zone' } }),
      422,
      'validation-failed',
    );
    const created = await api.post(path, { user: 'ava', json: body });
    expect(created.status).toBe(201);
    const venue = created.json();
    const one = await api.get(`${path}/${venue.id}`, { user: 'emma' });
    expect(one.header('ETag')).toBe(created.header('ETag'));
    problem(
      await api.patch(`${path}/${venue.id}`, { user: 'ava', json: { name: 'B' } }),
      428,
      'precondition-required',
    );
    const updated = await api.patch(`${path}/${venue.id}`, {
      user: 'ava',
      headers: { 'If-Match': one.header('ETag') as string },
      json: { name: 'Annex B', timezone: 'America/Lima' },
    });
    expect(updated.status).toBe(200);
    expect(updated.json().version).toBe(2);
    problem(
      await api.patch(`${path}/${venue.id}`, {
        user: 'ava',
        headers: { 'If-Match': updated.header('ETag') as string },
        json: { timezone: 'no zone' },
      }),
      422,
      'validation-failed',
    );
    problem(await api.get(`${path}/${FX.venues['aa-sala']}`, { user: 'ava' }), 404, 'not-found');
  });

  it('test_noop_patch_keeps_version_and_writes_no_audit', async () => {
    // Spec 1.1 (#7): a PATCH that changes nothing keeps version and ETag and is not audited.
    const { api } = suite;
    const venuePath = `${ORG_PATH}/venues/${FX.venues['nw-lab']}`;
    const venue = await api.get(venuePath, { user: 'ava' });
    const name = venue.json().name;
    const auditPath = `${ORG_PATH}/audit`;
    const before = (await api.get(auditPath, { user: 'ava', params: { resourceType: 'venue' } })).json().data
      .length;
    const same = await api.patch(venuePath, {
      user: 'ava',
      headers: { 'If-Match': venue.header('ETag') as string },
      json: { name },
    });
    expect(same.status).toBe(200);
    expect(same.header('ETag')).toBe(venue.header('ETag'));
    expect(same.json().version).toBe(1);
    const after = (await api.get(auditPath, { user: 'ava', params: { resourceType: 'venue' } })).json().data
      .length;
    expect(after).toBe(before);

    const memberPath = `${ORG_PATH}/members/${uid('ava')}`;
    const member = await api.get(memberPath, { user: 'ava' });
    const kept = await api.patch(memberPath, {
      user: 'ava',
      headers: { 'If-Match': member.header('ETag') as string },
      json: { role: 'owner' },
    });
    expect(kept.status).toBe(200);
    expect(kept.header('ETag')).toBe(member.header('ETag'));
    expect(kept.json().version).toBe(member.json().version);
  });
});
