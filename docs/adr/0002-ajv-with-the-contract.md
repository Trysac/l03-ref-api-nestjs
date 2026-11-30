# ADR-0002: Ajv 8 with the contract's schemas instead of class-validator

- Status: accepted (revisable-por-miguel)
- Date: 2026-11-30

## Context
- The contract (`openapi.yaml`, JSON Schema 2020-12) is the single source of truth for request bodies.
- `class-validator` DTOs would duplicate every schema and drift from the contract.

## Decision
- Load `resources/contract/openapi.yaml` at boot, compile each request body and parameter schema with Ajv 8
  (`ajv/dist/2020`, `ajv-formats`), and validate in one Nest pipe keyed by `operationId`.
- Reject any object key that starts with `$` or contains `.` before validation (Mongo operator injection).
- Errors map to `422 validation-failed` problem bodies with the contract's error shape.

## Alternatives
- `class-validator` + `class-transformer`: Nest default, but a second source of truth.
- Fastify route schemas only: tied to the adapter and loses the per-operation error mapping.

## Consequences
- + Contract changes reach validation by re-syncing one file (`make spec-sync`).
- − No TypeScript types from DTO classes; types come from `openapi-typescript` generation instead.
