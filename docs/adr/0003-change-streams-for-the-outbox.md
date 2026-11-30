# ADR-0003: Change streams for the webhook outbox, with an in-process dispatcher for local-lite

- Status: accepted (revisable-por-miguel)
- Date: 2026-11-30

## Context
- Webhooks must leave only after the mutation commits (transactional outbox, R1-comun §3).
- The sheet asks for a change-stream relay with a 30 s sweep fallback; change streams need a replica set.

## Decision
- Outbox rows are written in the same transaction as the mutation (Mongo) or the same synchronous turn (local-lite).
- Mongo: `OutboxRelay` watches `outbox` inserts (`fullDocument`), sends signed deliveries, records attempts;
  a sweep every 30 s picks rows whose `nextAttemptAt` passed (missed events, restarts).
- Local-lite: the same `Dispatcher` port is fed by an in-process queue drained on a timer and on demand.
- Backoff 60, 120, 240, 480, 960, 1920 s; 6 attempts; then `failed`.

## Alternatives
- Polling only: simpler, adds up to one poll interval of latency (the other twins use it; we measure the delta).

## Consequences
- + Delivery latency is the network round trip, not a poll interval.
- − Needs a replica set; resume tokens are not persisted in v1 (the sweep covers the gap).
