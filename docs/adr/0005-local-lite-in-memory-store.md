# ADR-0005: Local-lite runs on an in-memory store; MongoDB stays the target design

- Status: accepted (revisable-por-miguel)
- Date: 2026-11-30

## Context
- The portfolio manager's brief asks for a real database without Docker ("Postgres real"); the L03 sheet asks
  for MongoDB 8 — the family's only document variant. Precedence: protocol > R1-comun > sheet; R1-comun leaves the
  database to each twin, so the sheet's MongoDB wins and Postgres is not used here.
- No MongoDB server is installed; a full Mongo runtime for all 45 operations is a large slice.

## Decision
- The application core is synchronous over a `Store` port. Local-lite binds an in-memory store; every use case
  runs within one event-loop turn, so writes are linearizable without locks (RN-04 by construction).
- The MongoDB adapter covers the concurrency-critical slice (reserve, cancel + promote, outbox, RN-02 index) and
  is tested against a real `mongod` (ADR 0004). Wiring every operation to Mongo is docker-phase task D2.

## Alternatives
- Native PostgreSQL install: contradicts the sheet and duplicates L01/L04.
- Native MongoDB MSI (winget): heavier, a Windows service that changes the machine.

## Consequences
- + Conformance runs on any machine with Node; the Mongo strategy is still exercised on a real engine.
- − Local-lite state is lost on restart (acceptable for a reference demo; documented in README limitations).
