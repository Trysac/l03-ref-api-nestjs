# Diff review — Mongo slice (abf5f03..494d61d)

Date: 2026-11-30 · Reviewer: `diff-reviewer` subagent (Opus, low effort, fresh context) · Verdict: **PASS**

Scope: `src/infrastructure/mongo`, `test/mongo`, against SPEC.md and ADR 0001. Input taken as given:
`npx vitest run test/mongo` 23/23 on a real `mongod` 8.0.4 replica set, after the T11 fix (7a66f1e, authorized by Miguel).

Spec checks: RN-04 single `findOneAndUpdate` with `$expr` guard (300-way race on 50 seats), RN-02 partial unique
index, RN-03 `$ceil` waitlist cap, RN-01 not-bookable events, cancel + promote + outbox in `withTransaction`
(snapshot read, majority write), change-stream relay with resume token and 30 s sweep, operator-key guard: all OK.

Critical/High: none.

Medium notes (follow-ups, not blocking):
1. `test/mongo/capacity-store.test.ts:68` only checks the retry counter is `>= 0`; no test forces a
   `TransientTransactionError`.
2. `outbox-relay.ts:89-94`: a change-stream error (not a `stop()` close) ends the pump; delivery falls back to the
   30 s sweep with no log or metric.
3. `outbox-relay.ts:61-63`: sweep and stream can deliver the same row twice (at-least-once); consumers must dedupe on
   `_id`, which the handler contract does not state.
4. `mongo-capacity-store.ts:139,152`: `getEventCounters` and `listBookings` skip `assertSafeMongoInput` (read-only
   helpers today).
5. `mongo-capacity-store.ts:280`: O(n²) `includes` and per-row outbox inserts lengthen large promotion transactions.
