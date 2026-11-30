# SPEC: <feature-slug>
<!-- ≤120 lines. Dense. SHALL/MUST. Delete unused sections. -->

## Goal / Why
- <one line outcome>
- <one line reason>

## Out of Scope
- <explicit non-goal>

## Interface Contracts
- `<signature or endpoint>` → `<input>` / `<output>` / `<errors>`

## Requirements
- R1 GIVEN <state> WHEN <action> THEN system SHALL <effect>.
- R2 GIVEN <state> WHEN <invalid input> THEN system MUST reject with `<error>`.

## Task plan (atomic)
- [ ] T1 (R1) <test first, then code> — verify: `<cmd>`
- [ ] T2 (R2) <...> — verify: `<cmd>`

## Open questions (≤5, closed)
- [NEEDS CLARIFICATION] <yes/no question>

## Invariants
- <must stay true across all tasks>
