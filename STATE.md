# Aforo API NestJS — state

Last update: 2026-11-30 (T11 authorized, Mongo slice merged, v1.1.0)
Phase: F4 — closed v1.1.0 (core port + Mongo slice, conformance full 379/379)

## Waiting on Miguel
- Public preparation: choose licence (MIT kept or Apache-2.0), choose history rewrite or publish without history, then decision 4 to make the repo public (since 2026-12-01; ref odd/tasks/public-prep.md P4-P6)
none (2026-11-30 19:5x, via the portfolio manager: ADRs accepted if enterprise grade; repo stays private, publication decided later with the portfolio; Docker authorized with teardown of anything unused; Cloudflare deploy moves to the hub at the end of wave 5)

## Blocked
none

## Next step
- Docker phase unblocked: odd/tasks/docker-phase.md D1-D5; bring up only what is in use and `docker compose down` after.
- Follow-up: pin the validated address in webhook delivery (DNS rebinding, `docs/reviews/2026-11-30-security-review.md`).

## Blocks
| Block | Content | Status | Verify |
|---|---|---|---|
| B1 | Full Aforo contract 2.0.0 on NestJS 11 + Fastify (local-lite) | done | `python scripts/run_ci.py ci` |
| B2 | Mongo capacity slice + change-stream relay | done | `npx vitest run test/mongo` |
| DP | Docker phase (Mongo rs runtime, image, ZAP, bench, OTel) | needs-miguel | `odd/tasks/docker-phase.md` |
