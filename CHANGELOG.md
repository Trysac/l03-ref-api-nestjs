# Changelog

All notable changes follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [SemVer](https://semver.org/).

## [1.1.0] — 2026-11-30

### Added
- MongoDB capacity slice (`src/infrastructure/mongo`): one `findOneAndUpdate` guarded by `$expr` (RN-04), partial
  unique index (RN-02), waitlist cap (RN-03), cancel + promotion + outbox in `withTransaction`, change-stream relay
  with a sweep fallback; 23 tests on a real `mongod` replica set, including a 300-request race.

### Fixed
- RN-03 test expectation: booking c (1 seat, 1 free of 4) is `confirmed`, as the oracle decides (T11, authorized by Miguel).

## [1.0.0] — 2026-11-30

### Added
- Aforo contract 2.0.0 on NestJS 11 + Fastify 5: all 45 operations, ops endpoints, test-mode endpoints.
- Ajv validation compiled from the contract; problem+json in es/en; ETag/If-Match, idempotency, cursors, CSV and iCal.
- Auth: ES256 JWT (`jose`), argon2id, refresh rotation with reuse detection, JWKS.
- Webhooks: HMAC-signed deliveries, backoff, SSRF guard, in-process dispatcher.
- Local gate `scripts/run_ci.py` (build, Biome, tsc, Vitest + coverage, conformance, npm audit, gitleaks), pre-push hook.
- Conformance evidence: full profile 379/379 (`evidence/2026-11-30/`).
- ADRs 0001-0005, reviews in `docs/reviews/`, devlog v1.

### Not included
- MongoDB capacity slice (`feat/mongo-slice`): waits on T11 (`docs/handoff/miguel-checklist.md`).
- Docker phase (replica set runtime, image, ZAP, bench, OTel): waits on D1-D5.
