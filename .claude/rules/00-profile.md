# Profile: backend-enterprise (variant B)
- Always B: SPEC ≤120, interface contract, ADR ≤40, one slice/session, sequential merges.
- TDD lock: RED commit → `.claude/.tdd-green` → GREEN, zero test edits.
- Gates: PostToolBatch typecheck, Stop gate, `diff-reviewer` (Opus low; medium for security/core).
- Contract first: OpenAPI/proto → code. No contract change without contract test.
- Migrations forward-only, reversible plan in ADR, reviewed pre-apply. Never edit applied ones.
- OpenSpec: deltas vs `openspec/specs/`; archive on merge.
- LSP: jdtls, csharp, gopls, pyright. `vendor/` `target/` `.venv/` `bin/` `obj/` `build/` denied.
- DB via `just` recipes; never inline credentials.
- Rules: `.claude/rules/api-contracts.md` `migrations.md` `openspec-deltas.md` `contract-tests.md`.
