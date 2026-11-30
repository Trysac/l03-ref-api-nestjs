# Aforo API NestJS — state

Last update: 2026-11-30 (v1.0.0 tagged: reviews PASS, docs, CHANGELOG)
Phase: F4 — closed v1.0.0 (core port, conformance full 379/379); Mongo slice waits on T11

## Waiting on Miguel
- Review ADRs 0001-0005 tagged revisable-por-miguel (since 2026-11-30; ref odd/tasks/l03-aforo-api.md T9)
- Decide when to make the repository public (since 2026-11-30; ref odd/tasks/l03-aforo-api.md T10)
- Authorize a one-line fix of a wrong RED expectation: `test/mongo/capacity-store.test.ts:77` (branch `feat/mongo-slice`) expects booking c to be `sold_out`, but the oracle's `decide_booking` (r1-aforo-spec `src/aforo_oracle/domain/rules.py`) confirms whenever the seats fit (a=3 of 4 leaves 1 seat, so c=1 is `confirmed`). The wrong value came in with cd51889; the TDD lock denies test edits in GREEN, so the branch stays unmerged (since 2026-11-30; ref odd/tasks/l03-aforo-api.md T11)
- Authorize Docker for the Mongo replica set runtime, image, ZAP, bench and OTel (since 2026-11-30; ref odd/tasks/docker-phase.md D1-D5)

## Blocked
- T4 Mongo slice merge: blocked by T11 (needs-miguel)

## Next step
- On T11 yes: fix `test/mongo/capacity-store.test.ts:77`, merge `feat/mongo-slice`, F009 passes, v1.1.0.
- Follow-up: pin the validated address in webhook delivery (DNS rebinding, `docs/reviews/2026-11-30-security-review.md`).

## Blocks
| Block | Content | Status | Verify |
|---|---|---|---|
| B1 | Full Aforo contract 2.0.0 on NestJS 11 + Fastify (local-lite) | done | `python scripts/run_ci.py ci` |
| B2 | Mongo capacity slice + change-stream relay (`feat/mongo-slice`) | needs-miguel | `npx vitest run test/mongo` |
| DP | Docker phase (Mongo rs runtime, image, ZAP, bench, OTel) | needs-miguel | `odd/tasks/docker-phase.md` |
