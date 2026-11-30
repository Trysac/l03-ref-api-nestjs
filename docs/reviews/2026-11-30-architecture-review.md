# Architecture review — core port

Date: 2026-11-30 · Reviewers: `diff-reviewer` + lead · Verdict: PASS, one deviation recorded

- Boundaries hold: `src/domain` imports nothing from application, infrastructure or http; `src/application`
  imports nothing from infrastructure or http (grep).
- Deviation from SPEC §3: the HTTP edge is one `HttpServer` registering Fastify routes on the Nest application's
  instance, not one Nest controller per resource group with guards and interceptors. Reason: a faithful port of
  the oracle's single request pipeline (validation, idempotency, ETag, rate limit, problem rendering in a fixed
  order) that the conformance suite checks byte for byte. NestJS still owns the lifecycle (`NestFactory`,
  shutdown hooks). Follow-up for Miguel's ADR review (T9): accept it or ask for controllers.
- Concurrency: local-lite keeps RN-04 by running each use case inside one event-loop turn (ADR 0005); the
  Mongo conditional update (ADR 0001) is on `feat/mongo-slice`, waiting on T11.
