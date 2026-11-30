# Docker phase

Objective: Run every check that needs containers once Miguel authorizes Docker for this repo.
Branch: `main`
Delivery: direct merge to main after local `make ci`
Runner: `docker compose up -d --wait && make e2e`

## Specs
- S1 Protocol §3.0.5: every task that needs Docker is listed here as `needs-miguel` with the RAM estimate.
- S2 Sheet L03: MongoDB 8 one-node replica set (`rs0`) in compose, `node:24-alpine` image with `pnpm deploy --prod`-equivalent, OTel auto-instrumentation.

## Tasks
| ID | Task | Specs | Route | Status | Commit |
|---|---|---|---|---|---|
| D1 | OCI image `node:24-alpine`, non-root, `--max-old-space-size`, size and Trivy scan (0 High/Critical) | S1, S2 | inline | needs-miguel (autorizar Docker; RAM estimada: 1 GB) | |
| D2 | MongoDB 8 rs0 in compose; wire every operation to the Mongo adapters with `$jsonSchema` validation; full conformance against Mongo | S1, S2 | inline | needs-miguel (autorizar Docker; RAM estimada: 2 GB) | |
| D3 | OWASP ZAP API scan against the compose stack (0 High) | S1 | inline | needs-miguel (autorizar Docker; RAM estimada: 2 GB) | |
| D4 | k6 bench (R1 fixed profile) and race at 300 VUs against Mongo; webhook latency change stream vs polling | S1, S2 | inline | needs-miguel (autorizar Docker; RAM estimada: 2.5 GB) | |
| D5 | Jaeger OTel exporter (`@opentelemetry/sdk-node`) and the `vhs` recording | S1 | inline | needs-miguel (autorizar Docker; RAM estimada: 1 GB) | |
