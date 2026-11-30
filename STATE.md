# Aforo API NestJS — state

Last update: 2026-11-30 (T11 authorized, Mongo slice merged, v1.1.0)
Phase: F4 — closed v1.1.0 (core port + Mongo slice, conformance full 379/379)

## Waiting on Miguel
- Review ADRs 0001-0005 tagged revisable-por-miguel (since 2026-11-30; ref odd/tasks/l03-aforo-api.md T9)
- Decide when to make the repository public (since 2026-11-30; ref odd/tasks/l03-aforo-api.md T10)
- Authorize Docker for the Mongo replica set runtime, image, ZAP, bench and OTel (since 2026-11-30; ref odd/tasks/docker-phase.md D1-D5)

## Blocked
none

## Next step
- Follow-up: pin the validated address in webhook delivery (DNS rebinding, `docs/reviews/2026-11-30-security-review.md`).

## Blocks
| Block | Content | Status | Verify |
|---|---|---|---|
| B1 | Full Aforo contract 2.0.0 on NestJS 11 + Fastify (local-lite) | done | `python scripts/run_ci.py ci` |
| B2 | Mongo capacity slice + change-stream relay | done | `npx vitest run test/mongo` |
| DP | Docker phase (Mongo rs runtime, image, ZAP, bench, OTel) | needs-miguel | `odd/tasks/docker-phase.md` |
