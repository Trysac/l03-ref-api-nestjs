/** Port of test_invitations.py: spec 2.0 (RN-15), uniform invitations replace the direct `addMember` of 1.x. */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  type ApiResponse,
  ATENEO,
  days,
  type Json,
  NOW,
  ORG,
  ORG_PATH,
  plus,
  problem,
  uid,
  useApi,
} from '../support/harness';

const MEMBERS = `${ORG_PATH}/members`;
const INVITATIONS = `${ORG_PATH}/invitations`;
const MINE = '/api/v1/me/invitations';
const FIELDS = new Set(['id', 'orgId', 'email', 'role', 'status', 'createdAt', 'expiresAt']);

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('invitations', () => {
  const suite = useApi();

  const invite = (email: string, role = 'member', user = 'ava'): Promise<ApiResponse> =>
    suite.api.post(MEMBERS, { user, json: { email, role } });

  const audit = async (params: Record<string, string> = {}): Promise<Json[]> =>
    (await suite.api.get(`${ORG_PATH}/audit`, { user: 'ava', params: { limit: '100', ...params } })).json()
      .data;

  it('test_add_member_is_uniform_for_known_unknown_and_member_emails', async () => {
    const replies = [
      await invite('lucia@aforo.example'), // an account, not a member of northwind
      await invite('nobody-at-all@aforo.example'), // no account
      await invite('emma@aforo.example'), // already a member
    ];
    for (const reply of replies) {
      expect(reply.status, reply.text).toBe(202);
      const body = reply.json();
      expect(new Set(Object.keys(body))).toEqual(FIELDS);
      expect(body.orgId).toBe(ORG);
      expect(body.role).toBe('member');
      expect(body.status).toBe('pending');
      expect(body.createdAt).toBe('2027-03-01T12:00:00Z');
      expect(body.expiresAt).toBe('2027-03-08T12:00:00Z');
      expect(reply.header('Location')).toBe(`${INVITATIONS}/${body.id}`);
      expect(reply.hasHeader('etag')).toBe(false);
    }
    const names = replies.map((r) => {
      const set = r.headerNames();
      set.delete('content-length');
      return set;
    });
    expect(names[0]).toEqual(names[1]);
    expect(names[1]).toEqual(names[2]);
    expect(new Set(replies.map((r) => r.json().id)).size).toBe(3);
  });

  it('test_add_member_does_not_create_a_membership_or_audit_one', async () => {
    const { api } = suite;
    const invited = (await invite('LUCIA@aforo.example', 'staff')).json();
    expect(invited.email).toBe('lucia@aforo.example');
    problem(await api.get(`${MEMBERS}/${uid('lucia')}`, { user: 'ava' }), 404, 'not-found');
    expect(await audit({ resourceType: 'membership' })).toHaveLength(0);
    const entries = await audit({ resourceType: 'invitation' });
    expect(entries.map((e) => e.action)).toEqual(['invitation.create']);
    expect(entries[0].actorId).toBe(uid('ava'));
    expect(entries[0].resourceId).toBe(invited.id);
    expect(entries[0].patch).toEqual([{ op: 'add', path: '', value: invited }]);
  });

  it('test_repeat_returns_the_same_pending_invitation_and_keeps_the_role', async () => {
    const first = (await invite('lucia@aforo.example', 'member')).json();
    const again = await invite('Lucia@Aforo.Example', 'owner');
    expect(again.status).toBe(202);
    expect(again.json()).toEqual(first);
    expect(await audit({ resourceType: 'invitation' })).toHaveLength(1);
  });

  it('test_shape_validation_and_precedence_are_unchanged', async () => {
    const { api } = suite;
    problem(await invite('lucia@aforo.example', 'admin'), 422, 'validation-failed');
    problem(await invite('not-an-email'), 422, 'validation-failed');
    problem(
      await api.post(MEMBERS, {
        user: 'ava',
        content: Buffer.from('{'),
        headers: { 'Content-Type': 'application/json' },
      }),
      400,
      'malformed-request',
    );
    problem(await invite('lucia@aforo.example', 'member', 'noah'), 403, 'forbidden');
    problem(await invite('lucia@aforo.example', 'member', 'emma'), 403, 'forbidden');
    problem(
      await api.post(`/api/v1/orgs/${ATENEO}/members`, {
        user: 'ava',
        json: { email: 'x@aforo.example', role: 'member' },
      }),
      404,
      'not-found',
    );
  });

  it('test_invite_rate_limit_is_20_per_user_and_counts_every_outcome', async () => {
    const { api } = suite;
    for (let n = 0; n < 19; n++) expect((await invite(`limit-${n}@aforo.example`)).status).toBe(202);
    problem(await invite('bad', 'member'), 422, 'validation-failed'); // 20th, still counted
    const limited = problem(await invite('limit-20@aforo.example'), 429, 'rate-limited');
    expect(limited.status).toBe(429);
    const last = await invite('limit-21@aforo.example');
    expect(Number(last.header('Retry-After'))).toBeGreaterThan(0);
    expect(last.header('RateLimit-Policy')).toContain('"invite";q=20;w=600');
    expect((await invite('other@aforo.example', 'member', 'lucia')).status).toBe(404); // own counter
    expect((await api.post('/__test__/reset')).status).toBe(204);
    expect((await invite('after-reset@aforo.example')).status).toBe(202);
  });

  it('test_owner_lists_invitations_newest_first_with_status_filter', async () => {
    const { api } = suite;
    const first = (await invite('one@aforo.example')).json();
    const second = (await invite('two@aforo.example')).json();
    const listed = (await api.get(INVITATIONS, { user: 'ava' })).json();
    expect(listed.data.map((i: Json) => i.id)).toEqual([second.id, first.id]);
    expect(listed.nextCursor).toBeNull();
    expect((await api.delete(`${INVITATIONS}/${first.id}`, { user: 'ava' })).status).toBe(204);
    const revoked = (await api.get(INVITATIONS, { user: 'ava', params: { status: 'revoked' } })).json().data;
    expect(revoked.map((i: Json) => i.id)).toEqual([first.id]);
    expect(revoked[0].status).toBe('revoked');
    const paged = (await api.get(INVITATIONS, { user: 'ava', params: { limit: '1' } })).json();
    expect(paged.data).toHaveLength(1);
    expect(paged.nextCursor).toBeTruthy();
    problem(
      await api.get(INVITATIONS, { user: 'ava', params: { status: 'nope' } }),
      400,
      'malformed-request',
    );
    problem(await api.get(INVITATIONS, { user: 'noah' }), 403, 'forbidden');
    problem(await api.get(`/api/v1/orgs/${ATENEO}/invitations`, { user: 'ava' }), 404, 'not-found');
  });

  it('test_revoke_is_idempotent_and_audited_once', async () => {
    const { api } = suite;
    const invitation = (await invite('lucia@aforo.example')).json();
    const path = `${INVITATIONS}/${invitation.id}`;
    problem(await api.delete(path, { user: 'noah' }), 403, 'forbidden');
    expect((await api.delete(path, { user: 'ava' })).status).toBe(204);
    expect((await api.delete(path, { user: 'ava' })).status).toBe(204);
    const actions = (await audit({ resourceId: invitation.id })).map((e) => e.action);
    expect(actions).toEqual(['invitation.revoke', 'invitation.create']);
    const revoke = (await audit({ resourceId: invitation.id }))[0] as Json;
    expect(revoke.patch).toEqual([{ op: 'replace', path: '/status', value: 'revoked' }]);
    problem(await api.post(`${MINE}/${invitation.id}/accept`, { user: 'lucia' }), 404, 'not-found');
    problem(await api.delete(`${INVITATIONS}/${randomUUID()}`, { user: 'ava' }), 404, 'not-found');
    problem(await api.delete(`${INVITATIONS}/not-a-uuid`, { user: 'ava' }), 404, 'not-found');
    // An invitation of another organization is 404 through this organization's path.
    const foreign = (
      await api.post(`/api/v1/orgs/${ATENEO}/members`, {
        user: 'lucia',
        json: { email: 'ava@aforo.example', role: 'member' },
      })
    ).json();
    problem(await api.delete(`${INVITATIONS}/${foreign.id}`, { user: 'ava' }), 404, 'not-found');
    // After a revoke, a new invitation for the same email is a new one.
    expect((await invite('lucia@aforo.example')).json().id).not.toBe(invitation.id);
  });

  it('test_accept_creates_the_membership_and_audits_it', async () => {
    const { api } = suite;
    const invitation = (await invite('lucia@aforo.example', 'staff')).json();
    const mine = (await api.get(MINE, { user: 'lucia' })).json();
    expect(mine.nextCursor).toBeNull();
    expect(mine.data).toEqual([{ ...invitation, orgName: 'Northwind Learning' }]);
    expect((await api.get(MINE, { user: 'emma' })).json().data).toEqual([]);
    problem(await api.post(`${MINE}/${invitation.id}/accept`, { user: 'emma' }), 404, 'not-found');
    const accepted = await api.post(`${MINE}/${invitation.id}/accept`, { user: 'lucia' });
    expect(accepted.status, accepted.text).toBe(201);
    const member = accepted.json();
    expect(member.userId).toBe(uid('lucia'));
    expect(member.role).toBe('staff');
    expect(member.version).toBe(1);
    expect(accepted.header('ETag')).toBeTruthy();
    expect(accepted.header('Location')).toBe(`${MEMBERS}/${uid('lucia')}`);
    expect((await api.get(`${MEMBERS}/${uid('lucia')}`, { user: 'ava' })).json()).toEqual(member);
    problem(await api.post(`${MINE}/${invitation.id}/accept`, { user: 'lucia' }), 404, 'not-found');
    expect((await api.get(MINE, { user: 'lucia' })).json().data).toEqual([]);
    const status = (await api.get(INVITATIONS, { user: 'ava' })).json().data[0].status;
    expect(status).toBe('accepted');
    problem(await api.delete(`${INVITATIONS}/${invitation.id}`, { user: 'ava' }), 409, 'invalid-transition');
    const entries = await audit();
    const byAction: Record<string, Json> = Object.fromEntries(entries.map((e) => [e.action, e]));
    for (const action of ['invitation.create', 'invitation.accept', 'membership.create']) {
      expect(Object.keys(byAction)).toContain(action);
    }
    expect(byAction['invitation.accept']?.actorId).toBe(uid('lucia'));
    expect(byAction['invitation.accept']?.patch).toEqual([
      { op: 'replace', path: '/status', value: 'accepted' },
    ]);
    expect(byAction['membership.create']?.actorId).toBe(uid('lucia'));
    expect(byAction['membership.create']?.resourceId).toBe(uid('lucia'));
  });

  it('test_accept_by_a_member_is_409_and_unknown_ids_are_404', async () => {
    const { api } = suite;
    const invitation = (await invite('emma@aforo.example', 'owner')).json();
    problem(await api.post(`${MINE}/${invitation.id}/accept`, { user: 'emma' }), 409, 'member-exists');
    expect((await api.get(`${MEMBERS}/${uid('emma')}`, { user: 'ava' })).json().role).toBe('member');
    problem(await api.post(`${MINE}/${randomUUID()}/accept`, { user: 'emma' }), 404, 'not-found');
    problem(await api.post(`${MINE}/not-a-uuid/accept`, { user: 'emma' }), 404, 'not-found');
  });

  it('test_a_user_who_registers_later_can_accept', async () => {
    const { api } = suite;
    const invitation = (await invite('newcomer@aforo.example')).json();
    const registered = await api.post('/api/v1/auth/register', {
      json: { email: 'NewComer@aforo.example', password: 'Newcomer-2027!', displayName: 'New Comer' },
    });
    expect(registered.status).toBe(201);
    const auth = bearer(registered.json().accessToken);
    expect((await api.get(MINE, { headers: auth })).json().data.map((i: Json) => i.id)).toEqual([
      invitation.id,
    ]);
    const accepted = await api.post(`${MINE}/${invitation.id}/accept`, { headers: auth });
    expect(accepted.status).toBe(201);
    expect(accepted.json().displayName).toBe('New Comer');
  });

  it('test_invitations_expire_after_seven_days_on_the_business_clock', async () => {
    const { api } = suite;
    const invitation = (await invite('lucia@aforo.example')).json();
    api.setNow(plus(NOW, days(7)));
    expect((await api.get(MINE, { user: 'lucia' })).json().data).toEqual([]);
    problem(await api.post(`${MINE}/${invitation.id}/accept`, { user: 'lucia' }), 404, 'not-found');
    const listed = (await api.get(INVITATIONS, { user: 'ava', params: { status: 'expired' } })).json().data;
    expect(listed.map((i: Json) => i.id)).toEqual([invitation.id]);
    expect(listed[0].status).toBe('expired');
    expect((await api.delete(`${INVITATIONS}/${invitation.id}`, { user: 'ava' })).status).toBe(204);
    expect(await audit({ resourceId: invitation.id })).toHaveLength(1); // expired: nothing to revoke
    const renewed = (await invite('lucia@aforo.example')).json();
    expect(renewed.id).not.toBe(invitation.id);
    expect(renewed.status).toBe('pending');
    expect(renewed.expiresAt).toBe('2027-03-15T12:00:00Z');
  });

  it('test_reset_clears_invitations', async () => {
    const { api } = suite;
    await invite('lucia@aforo.example');
    expect((await api.post('/__test__/reset')).status).toBe(204);
    expect((await api.get(INVITATIONS, { user: 'ava' })).json().data).toEqual([]);
  });
});
