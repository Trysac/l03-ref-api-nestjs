# Core rules

## Principles
- Verify before claiming: run, read output, report.
- 1 chat = 1 vertical slice, from repo root.
- Grep `files_with_matches` → Read line ranges.
- Failing test → fix code, never the test. `git push --force` → `--force-with-lease`.
- `.env`, keys, `.credentials.json` → never read; ask.
- Raw test runners → `just test` or `python scripts/test-compact.py --fast`.
- Plain paths, never `@file`.
- Repeat fix → "Don't X → Use Y" → deny/hook/linter.
- Codemod-First: same structural edit ≥5 files → `ast-grep --rewrite` rule or Python `ast` script, not N `Edit`s.
- Generator-First: boilerplate (CRUD, DTO, migration, scaffold) → local generator script.
- Map big modules → `ast-grep` patterns or `repomix --compress`, not full reads.

## Tool hierarchy
1. LSP plugin. 2. CLI `rg` `fd` `jq` `ast-grep` `gh` `playwright-cli`. 3. Haiku subagents `Explore` `test-runner` `log-triage`. 4. MCP: project `.mcp.json`, OAuth/live editors, ≤4–8.
- Banned: RTK, Caveman, Headroom, Playwright MCP, Serena (LSP exists), GitHub/Git/FS/Docker MCP, code-graph MCP. → `core/refs/tools.md`
- Minimal surface: every plugin, MCP server, skill not used by this repo → OFF (account plugins in claude.ai UI; local `enabledPlugins` false). → `core/refs/tools.md`

## SDLC phases
| Phase | Model | Output |
|---|---|---|
| 1 Spec | Opus medium; Explore Haiku | `SPEC.md` ≤120, ADR → `/clear` |
| 2 Build | Sonnet low/med, new session | RED → commit → `.claude/.tdd-green` → GREEN |
| 3 Review | Opus low `diff-reviewer` | PASS/BLOCK; fix CRIT/HIGH in Sonnet |
| 4 Close | Haiku low | `STATE.md`, `feature_list.json`, changelog |
- 2 fails same case → `/effort high`; 3rd or arch bug → STATE.md, new Opus high session. 2 review rounds → human. → `core/refs/sdlc.md`

## Context discipline
- 100K–140K tokens or phase end → `HANDOFF.md` + `/clear`.
- Model+effort before turn 1; never switch mid-session.
- Needs live history → `/fork`; noisy debug → `/rewind` summarize; cold (>1h) → HANDOFF, not `/compact`. → `core/refs/cache-surgery.md`
- Subagents: brief ≤8K chars (paths + question, not contents); no `fork`, no nesting; ≤12/session, ≤3 `general-purpose` → `Explore`/`impl-worker`/inline. Hook `guard_spawn.py` denies.
- Finished subagent → new one + summary. `xhigh` only after `high` fails; never `max`.
- Raw logs → `log-triage`. Multi-repo → separate sessions. Prices → `core/refs/cache-and-models.md`

## Verification discipline
- "Done" = focused test + `just verify` run, output reported.
- STATE.md checkpoint before `/compact`, `/clear`, escalation.
- `feature_list.json`: only `passes`, after `verification_cmd`.
- 3 tool failures same approach → stop, switch, tell user.

## Account guardrails
- ≤4 concurrent flows incl. subagents; stagger 10–15 s.
- Never sync `.credentials.json`, `~/.claude.json`, `projects/*.jsonl`, `worktrees/`.
- API keys only `~/.config/claude-api/`, per child process.

## Refs
`core/refs/tools.md` · `core/refs/sdlc.md` · `core/refs/cache-and-models.md` · `core/refs/cache-surgery.md` · `core/refs/windows-wsl.md` · `core/refs/anti-patterns.md`
