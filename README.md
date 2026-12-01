# Aforo API · NestJS

[Español](README.es.md)

> **Related repositories.** The contract and its conformance suite live in [r1-aforo-spec](https://github.com/Trysac/r1-aforo-spec),
> which lists the other Aforo implementations. Those repositories are pending publication: links to
> them may return 404 until they are public.

A TypeScript implementation of the Aforo booking contract 2.0.0 (`r1-aforo-spec` tag `v2.0.0`) on
NestJS 11 with the Fastify adapter. All 45 operations, problem+json errors in Spanish and English,
webhooks with signed deliveries, and a capacity rule (RN-04) that never oversells.

## Status

| Check | Result (main, 2026-11-30) |
|---|---|
| `python scripts/run_ci.py ci` | exit 0: build, Biome, tsc, Vitest 168 tests (23 on a real `mongod`), conformance fast, npm audit, gitleaks |
| Coverage | lines 96.5 % (gate 85 %), `src/domain` 97.6 % (gate 90 %) |
| Conformance, fast profile | 273/273 |
| Conformance, full profile | 379/379 ([evidence](evidence/2026-11-30/)) |

The MongoDB capacity slice (`src/infrastructure/mongo`: one `findOneAndUpdate` guarded by `$expr`, change-stream
outbox relay) runs 23 tests on a real `mongod` replica set (`npx vitest run test/mongo`), including a 300-request race.

## Run it

Requirements: Node ≥ 24, Python 3.12, `uv` (for the conformance suite). No Docker.

```sh
make setup        # npm ci, pin r1-aforo-spec into .aforo-spec, enable the git hooks
make up           # test mode on http://127.0.0.1:20380 (in-memory store, fixed clock)
make seed         # reset the running instance to the contract seed
make test         # Vitest with the coverage gate
make ci           # the full local gate
make e2e          # full conformance profile
```

Settings come from the environment: `AFORO_TEST_MODE`, `AFORO_CLOCK_FIXED` (test mode only), `AFORO_PORT`
(default 20380), `AFORO_ADDR` (default 127.0.0.1), `AFORO_WEBHOOK_SECRET_KEY`, `AFORO_JWT_PRIVATE_KEY_FILE`,
`AFORO_TRUSTED_PROXIES`. Test mode refuses to listen on a non-loopback address.

## Architecture

Hexagonal, with NestJS only at the edge:

- `src/domain`: pure rules (booking decision, windows, ETag, cursors, CSV, iCal, JSON Patch).
- `src/application`: use cases over ports (`Clock`, `Store`, `Notifier`, `TokenIssuer`, …).
- `src/infrastructure`: in-memory store, `jose` ES256 tokens, `argon2id`, contract loading with Ajv, webhook dispatcher.
- `src/http`: the Fastify routes registered on the Nest application, problem rendering, rate limits, i18n.

Decisions: [docs/adr](docs/adr/). Reviews: [docs/reviews](docs/reviews/). Build log: [devlog](devlog/) and
[docs/development-report.md](docs/development-report.md).

## License

MIT
