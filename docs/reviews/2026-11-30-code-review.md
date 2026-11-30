# Code review — core port

Date: 2026-11-30 · Reviewer: lead (inline) · Verdict: PASS with notes

- Behaviour is a port of the spec oracle; every route answers as the contract says (conformance full 379/379).
- Tests: Vitest 418 (unit, e2e through Fastify inject, config, CLI); coverage lines 96.5 %, `src/domain` 97.6 %.
- Biome: 0 errors, 5 `noExplicitAny` warnings (4 in `src/application/service.ts`, 1 in `src/application/store.ts`) on JSON shapes ported from the oracle.
  Follow-up: type them from the contract schemas.
- Fastify 5: `routerOptions.maxParamLength` set (no FSTDEP022); bodyless QUERY routed through an `onRequest`
  content-type default (`src/http/server.ts`).
- `src/application/service.ts` is large (oracle port in one class). Follow-up: split by resource group.
