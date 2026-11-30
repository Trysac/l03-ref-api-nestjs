# SPEC — L03 Aforo API (TypeScript · NestJS 11 on Fastify)

Status: phase 1 approved by ADR (autonomous protocol §1). Contract: `r1-aforo-spec` tag `v2.0.0`
(`contract/openapi.yaml`, 45 operations + webhook callbacks, `problems.yaml`, `seed/seed-v1.json`).
The contract is the source of truth; behaviour reference: the spec oracle (`src/aforo_oracle`) and L01 v1.0.0.

## 1. Goal
A NestJS implementation of the common Aforo spec (R1-comun §2–§5) that passes the black-box conformance suite of
`r1-aforo-spec` at 100 %, running locally without Docker (protocol §3.0), and that shows the sheet's MongoDB
strategy (atomic conditional update on one document, ADR 0001) against a real `mongod`.

## 2. Scope (v1)
- All 45 operations under `/api/v1`, `/healthz`, `/readyz`, `/metrics`, `/openapi.json`, `/.well-known/jwks.json`
  and `/__test__/{reset,users,fingerprint}` (404 unless `AFORO_TEST_MODE=true`).
- Rules RN-01…RN-15 as the contract states them; `problem+json` (RFC 9457) from `problems.yaml`, es/en (RN-14).
- Out of v1 (→ `odd/tasks/docker-phase.md`): MongoDB replica set runtime in compose, OCI image, ZAP, k6 bench,
  OTel export to Jaeger.

## 3. Architecture (hexagonal, NestJS only at the edge)
- `src/domain/*` pure TS: rules (booking decision, cancellation/check-in windows), ETag, cursor codec, CSV escape,
  iCal, JSON Patch, time. No Nest, no Fastify, no driver imports (checked by an arch test).
- `src/application/*` use cases over ports (`Clock`, `IdGenerator`, `TokenIssuer`, `PasswordHasher`, `Store`,
  `Notifier`, `UrlPolicy`). Plain TS; unit-tested without Nest.
- `src/infrastructure/*` adapters: in-memory store (local-lite), MongoDB capacity gate and outbox (ADR 0001, 0003),
  `jose` ES256, `argon2` argon2id, `undici` webhook transport.
- `src/http/*` Nest module on `@nestjs/platform-fastify`: one controller per resource group, guards (JWT, tenant,
  role), interceptors (request id, traceparent, idempotency, ETag/If-Match, rate limit, locale), a problem filter.
- Input validation: Ajv 8 compiled from the contract's JSON Schemas (ADR 0002); `$`/`.` keys rejected.
- `ContractGuard`: at boot in test mode, every registered route exists in `openapi.yaml` and vice versa.

## 4. Persistence and concurrency
- local-lite (ADR 0005): in-memory store; each use case runs synchronously inside one event-loop turn, so
  read-decide-write cannot interleave (RN-04 by construction). State resets via `/__test__/reset`.
- MongoDB design (ADR 0001): `events.findOneAndUpdate({_id, orgId, status:'published',
  $expr:{$lte:[{$add:['$seatsTaken', n]}, '$capacity']}}, {$inc:{seatsTaken:n, version:1}})`; waitlist the same on
  `waitlistTaken`; RN-02 partial unique index `{eventId, userId}` on active statuses; cancel + promote + outbox in
  `session.withTransaction` (retries `TransientTransactionError`). Tested on a real `mongod` replica set started by
  `mongodb-memory-server` (no Docker); 300 concurrent reservations on 50 seats → exactly 50.
- Outbox (ADR 0003): local-lite dispatcher drains in process; Mongo relay listens to a change stream with a 30 s
  sweep fallback. Signature `Aforo-Signature: t=<unix>,v1=<hex hmac-sha256>`; backoff 60…1920 s, 6 attempts.
- Ids UUIDv7 strings; timestamps UTC RFC 3339 `Z`.

## 5. Security
- Access JWT ES256 15 min with `kid`, JWKS; refresh opaque 32 bytes, SHA-256 at rest, rotation, reuse revokes family.
- argon2id m=19456 KiB, t=2, p=1. Tenant isolation → 404 (RN-11). Roles owner/staff/member in use cases.
- Rate limits 120/min/user, 10/min/IP on login; `RateLimit-Policy`, `RateLimit`, `Retry-After`.
- `@fastify/helmet`; 500 never leaks stack traces; webhook URLs re-validated (no private ranges, no redirects).

## 6. Ports
`127.0.0.1` only, block 20300–20399: 20380 API test mode (conformance target), 20381 non-test probe,
20390 local webhook receiver for tests.

## 7. Quality gates (`make ci`, < 10 min, logs `devlog/ci.jsonl`)
Biome (format + lint), `tsc --noEmit` strict + `noUncheckedIndexedAccess`, Vitest unit + e2e (`@nestjs/testing`,
Fastify inject) with v8 coverage ≥ 85 % lines (domain ≥ 90 %), Mongo slice tests on a real `mongod` (skipped with a
count if the binary is unavailable), conformance fast profile, `npm audit --audit-level=high`, gitleaks.
`make e2e` = full conformance profile; `make load` = race profile.

## 8. Acceptance
1. Conformance full profile 100 % green against a fresh instance on 20380 (evidence in `evidence/YYYY-MM-DD/`).
2. Race invariants exact in-process and on Mongo (confirmed seats = capacity; one response per idempotency key).
3. Vitest green, coverage gates met, `tsc` and Biome clean.
4. diff-reviewer PASS; code, security and architecture reviews in `docs/reviews/`.

## 9. Features (`feature_list.json`)
F1 skeleton, ops endpoints, contract guard · F2 auth + JWKS · F3 orgs, members, invitations · F4 venues + events ·
F5 bookings (RN-01…RN-08, idempotency, waitlist, promotion, check-in, CSV) · F6 webhooks + outbox ·
F7 audit, calendar tokens, iCal · F8 rate limit, metrics, i18n, test routes, seed · F9 Mongo capacity slice ·
F10 tooling, docs, devlog.
