# Diff review — core port (1d8a054..main)

Date: 2026-11-30 · Reviewer: `diff-reviewer` subagent (Opus, low effort, fresh context) · Verdict: **PASS**

Scope: `src scripts package.json biome.json tsconfig*.json vitest.config.ts .gitleaks.toml`, 36 files, +5092 lines,
against SPEC.md and ADRs 0001-0005. Inputs taken as given: `run_ci.py ci` exit 0 on 4def1e9, conformance full 379/379.

Critical/High: none.

Medium notes:
1. SSRF re-resolution (confirmed by the lead): the guard (`src/application/service.ts:1289`) resolves and checks the
   host, but delivery calls `fetch(request.url)` (`src/infrastructure/dispatcher.ts:52`), which resolves DNS again.
   A DNS-rebinding host can pass the check and connect to a private address. Follow-up: pin the validated address
   (undici `connect.lookup`) under a RED test.
2. Rate limits live in `src/http/adapter.ts:223-237`; a route registered outside the adapter would not be limited.
   Today every route goes through the adapter.
3. Shallow pass: one diff stat plus targeted greps; not a line-by-line read.
