# L03 Aforo API in NestJS

Objective: Implement the full Aforo contract 2.0.0 on NestJS 11 + Fastify (TypeScript), green on the shared conformance suite, without Docker, with the MongoDB atomic conditional update tested on a real mongod.
Branch: `main`
Delivery: short `feat/*` branches merged `--no-ff` to main after local `make ci` (protocol §2.1, no pull requests)
Runner: `python scripts/run_ci.py ci`

## Specs
Sources: `00a/01-planificacion/27b-portafolio-fichas/L03-ref-api-nestjs.md` (piece), `R1-comun.md` (family), contract `r1-aforo-spec` tag `v2.0.0`.
- S1 Repo per protocol §2: `l03-ref-api-nestjs`, MIT, private; ports `20300–20399` on 127.0.0.1.
- S2 Stack: Node ≥ 24, TypeScript strict, NestJS 11 on Fastify, Ajv 8 with the contract, jose ES256, argon2id, Vitest, Biome (ADR 0002, 0004).
- S3 Concurrency: atomic conditional update on the event document; partial unique index for RN-02 (ADR 0001).
- S4 Outbox via change streams with a 30 s sweep; in-process dispatcher in local-lite (ADR 0003).
- S5 Local-lite in-memory store; Mongo slice on a real mongod (ADR 0005).
- S6 Protocol obligations: devlog v1, seguimiento-v2, `portfolio.yaml`, `aforo.impl.yaml`, local gates, §9.

## Tasks
| ID | Task | Specs | Route | Status | Commit |
|---|---|---|---|---|---|
| T1 | Keystone, repo, SPEC, ADRs 0001-0005, tracking, devlog | S1, S6 | inline | done | |
| T2 | RED: Vitest unit (domain, application) and e2e (Fastify inject) suites | S2, S3 | subagent | done | aa387f5 |
| T3 | GREEN: domain, application, in-memory store, Nest HTTP edge for all 45 operations | S2, S5 | subagent | done | aa387f5 |
| T4 | Mongo capacity slice + change-stream relay on a real mongod | S3, S4 | subagent | blocked (T11; branch feat/mongo-slice d67b0b8) | |
| T5 | Local CI runner, conformance launcher, pre-push hook | S6 | inline | done | aa387f5 |
| T6 | Conformance full profile 100 %, race profile, evidence | S1, S3 | inline | done | 7ab97a7 |
| T7 | Reviews (code, security, architecture), diff-reviewer PASS | S6 | subagent | done | v1.0.0 |
| T8 | README en/es, manifests, CHANGELOG, development report, v1.0.0 | S6 | inline | done | v1.0.0 |
| T9 | Review ADRs 0001-0005 tagged revisable-por-miguel | S2, S3, S5 | human | needs-miguel (revisar ADRs 0001-0005) | |
| T10 | Make the repository public | S1 | human | needs-miguel (decidir cuándo hacer público el repo) | |
| T11 | Fix the wrong RN-03 expectation at `test/mongo/capacity-store.test.ts:77` (c must be `confirmed`) | S3 | human | needs-miguel (autorizar el arreglo de una línea del test RED) | |
