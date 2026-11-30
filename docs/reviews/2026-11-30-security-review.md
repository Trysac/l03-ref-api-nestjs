# Security review — core port

Date: 2026-11-30 · Reviewers: `diff-reviewer` + lead · Verdict: PASS, one medium follow-up

| Area | Finding | Evidence |
|---|---|---|
| Test mode | Only `AFORO_TEST_MODE=true|1`; refuses non-loopback hosts (exit 2); fixed clock ignored outside test mode | `src/cli.ts:47`, `src/config.ts:22-29` |
| Tokens | ES256 via `jose`; refresh rotation with reuse detection (conformance auth cases green) | `src/infrastructure/security.ts` |
| Passwords | argon2id | `src/infrastructure/security.ts` |
| Secret compare | length check + `timingSafeEqual` | `src/infrastructure/security.ts:140` |
| Webhook secrets | encrypted at rest with `AFORO_WEBHOOK_SECRET_KEY` (`SecretBox`) | `src/bootstrap.ts:73` |
| SSRF | guard at creation and before every attempt; **medium**: delivery re-resolves DNS (rebinding window) | `src/application/service.ts:1289`, `src/infrastructure/dispatcher.ts:52` |
| Rate limits | user 120/60 s; login/register 10, refresh 30 per IP; invite 20/600 s | `src/bootstrap.ts:91-97`, `src/http/adapter.ts:223-237` |
| Supply chain | `npm audit` clean; gitleaks clean (seed allow-listed, synthetic data) | `devlog/ci.jsonl` |
| Out of scope | ZAP scan (Docker phase D3) | `odd/tasks/docker-phase.md` |
