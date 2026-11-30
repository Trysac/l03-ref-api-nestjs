# L03 — checklist for Miguel

Everything below needs a decision only Miguel can make. Nothing here blocks v1.0.0 of the core port.

| # | Decision | Where | What happens on "yes" |
|---|---|---|---|
| T9 | Review ADRs 0001-0005 (tagged revisable-por-miguel) | `docs/adr/` | ADR status → accepted |
| T10 | Make the repository public | GitHub settings | `portfolio.yaml` `draft: false` |
| T11 | Authorize a one-line fix of the RN-03 expectation at `test/mongo/capacity-store.test.ts:77` on `feat/mongo-slice`: booking c (1 seat, 1 left of 4) must be `confirmed`, as the oracle's `decide_booking` says, not `sold_out` | branch `feat/mongo-slice` (d67b0b8) | fix the line, rerun `npx vitest run test/mongo`, merge `--no-ff`, F009 → passes, v1.1.0 |
| D1-D5 | Authorize Docker: Mongo replica set runtime, OCI image, ZAP, k6 bench, OTel | `odd/tasks/docker-phase.md` | docker phase starts |
