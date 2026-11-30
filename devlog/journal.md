# Journal

## 2026-11-30
- Opened L03 from the portfolio manager (wave 4, item 2). Usage at open: 41 % of the weekly all-models limit.
- Keystone gate: 10/11 PASS; `lock verify` failed on CLAUDE.md drift in two other repos (33, 34), not in L03 (E001).
- Global git email differs from the required author; set `user.email` locally in this repo (E002).
- Keystone v2.5.1 applied with the backend-enterprise profile before the first commit.
- Phase 1: SPEC.md, ADRs 0001-0005. The brief's "Postgres real" yields to the sheet's MongoDB (ADR 0005).
- Phase 2: core port of the oracle to NestJS 11 + Fastify 5 (domain, application, in-memory store, HTTP edge).
  Fastify 5 needed `routerOptions.maxParamLength` and a content-type default for bodyless QUERY (29 ST204 cases).
- Conformance fast 273/273, full 379/379; `run_ci.py ci` green with 418 tests, coverage 96.5 %.
- Mongo slice green except one RED expectation the lead got wrong (RN-03, E004); the TDD lock keeps it unmerged
  until Miguel authorizes the one-line fix (T11). Lesson: check every RED expectation against the oracle first.
- Phase 3: diff-reviewer PASS; medium follow-up on DNS rebinding in webhook delivery. Tagged v1.0.0.
- T11 authorized by Miguel ("Sí, autorizo T11", 2026-11-30): RN-03 test now expects c `confirmed` (7a66f1e);
  `npx vitest run test/mongo` 23/23 on a real mongod; feat/mongo-slice merged (494d61d). Tagged v1.1.0.
