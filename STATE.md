# Aforo API NestJS — state

Last update: 2026-11-30 (phase 1 spec)
Phase: 1 spec — ADRs 0001-0005 written; next RED

## Waiting on Miguel
- Review ADRs 0001-0005 tagged revisable-por-miguel (since 2026-11-30; ref odd/tasks/l03-aforo-api.md T9)
- Decide when to make the repository public (since 2026-11-30; ref odd/tasks/l03-aforo-api.md T10)
- Authorize Docker for the Mongo replica set runtime, image, ZAP, bench and OTel (since 2026-11-30; ref odd/tasks/docker-phase.md D1-D5)

## Blocked
none

## Next step
- Phase 2 RED: Vitest unit + e2e suites ported from the spec oracle behaviour, then GREEN.

## Blocks
| Block | Content | Status | Verify |
|---|---|---|---|
| B1 | Full Aforo contract 2.0.0 on NestJS 11 + Fastify (local-lite) plus the Mongo capacity slice | in-progress | `python scripts/run_ci.py ci && python scripts/run_ci.py e2e` |
| DP | Docker phase (Mongo rs runtime, image, ZAP, bench, OTel) | needs-miguel | `odd/tasks/docker-phase.md` |
