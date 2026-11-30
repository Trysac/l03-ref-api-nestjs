# ADR-0001: Atomic conditional update on the event document instead of a transaction

- Status: accepted (revisable-por-miguel)
- Date: 2026-11-30

## Context
- RN-04: 300 concurrent reservations on a 50-seat event must confirm exactly 50 seats.
- L03 is the only document-database twin of the R1 family (sheet §1); MongoDB updates on one document are atomic.

## Decision
- Keep `seatsTaken`, `waitlistTaken` and `version` on the event document. Reserve with one
  `findOneAndUpdate({_id, orgId, status:'published', $expr:{$lte:[{$add:['$seatsTaken', n]}, '$capacity']}},
  {$inc:{seatsTaken:n, version:1}}, {returnDocument:'after'})`; on `null`, try the waitlist with the same shape on
  `waitlistTaken` against `ceil(capacity × 0.5)`; on `null` again → `409 event-full`.
- RN-02: partial unique index `{eventId:1, userId:1}` with `status ∈ {confirmed, waitlisted}`; a duplicate insert
  compensates the seat counter (`$inc: -n`).
- Cancel + FIFO promotion + outbox rows run in `session.withTransaction` (ADR 0003).

## Alternatives
- Multi-document transaction for every reservation: correct but aborts under contention (`TransientTransactionError`).
- Pessimistic lock document: MongoDB has no row lock; emulation adds a round trip and a failure mode.

## Consequences
- + No lock, no transaction on the hot path; contention resolves in the storage engine.
- − Seat counters are denormalised; the insert-after-increment window needs compensation on a duplicate.
- Local-lite runs the same decision in memory (ADR 0005); the Mongo slice is tested on a real `mongod`.
