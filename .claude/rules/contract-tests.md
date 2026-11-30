---
paths:
  - "**/tests/**"
  - "**/*Test*.java"
  - "**/*_test.go"
  - "**/*.test.*"
---
# Contract tests
- Every contract field and error code has test through public interface.
- Provider verifies consumer contracts (Pact or schema-based) before merge.
- Assert: status, body schema, headers, persisted effect. Never assert only status.
- Never mock unit under test; mock only external I/O.
- Deterministic: fixed clocks, seeded IDs, no network.
- RED first: commit failing contract test, then implement.
- Run via `python scripts/test-compact.py`; never raw runners.
