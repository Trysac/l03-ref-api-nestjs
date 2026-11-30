---
paths:
  - "**/migrations/**"
  - "**/*.sql"
  - "**/db/**"
---
# Migrations
- Forward-only; one change per file; timestamped names.
- Never edit applied migration → add new one.
- Expand/contract: add nullable → backfill → enforce → drop later. Never drop and rename in one step.
- Never long locks on hot tables → `CREATE INDEX CONCURRENTLY`, batched backfills.
- Every migration: rollback plan in ADR or header comment.
- Test on copy with realistic row counts before apply.
- Never run migrations from agent session against shared/prod DBs → human applies.
- Data migrations separate from schema migrations.
