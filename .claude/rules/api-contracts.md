---
paths:
  - "**/openapi*.{yaml,yml,json}"
  - "**/*.proto"
  - "**/api/**"
---
# API contracts
- Contract is source of truth: change `openapi.yaml`/`*.proto` first, regenerate, then implement.
- Never remove/rename field or change type in place → add new field, deprecate old, remove after one release.
- Every endpoint: request schema, response schema, error schema, auth requirement.
- Errors: RFC 9457 problem details; stable `code` strings.
- Pagination cursor-based; never unbounded list responses.
- Idempotency keys on unsafe POST that create resources.
- Version in path (`/v1/`) or header; breaking change → new major.
- Lint contract in CI (`spectral lint`, `buf lint`, `buf breaking`).
