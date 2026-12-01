# Aforo API · NestJS

[English](README.md)

> **Repos relacionados.** El contrato y su suite de conformidad viven en [r1-aforo-spec](https://github.com/Trysac/r1-aforo-spec),
> que lista las demás implementaciones de Aforo. Esos repos están pendientes de publicar: sus enlaces
> pueden dar 404 hasta que sean públicos.

Implementación en TypeScript del contrato de reservas Aforo 2.0.0 (`r1-aforo-spec` tag `v2.0.0`) sobre
NestJS 11 con el adaptador Fastify. Las 45 operaciones, errores problem+json en español e inglés,
webhooks con entregas firmadas y una regla de aforo (RN-04) que nunca sobrevende.

## Estado

| Verificación | Resultado (main, 2026-11-30) |
|---|---|
| `python scripts/run_ci.py ci` | exit 0: build, Biome, tsc, Vitest 168 tests (23 sobre `mongod` real), conformidad rápida, npm audit, gitleaks |
| Cobertura | líneas 96.5 % (umbral 85 %), `src/domain` 97.6 % (umbral 90 %) |
| Conformidad, perfil rápido | 273/273 |
| Conformidad, perfil completo | 379/379 ([evidencia](evidence/2026-11-30/)) |

El slice de MongoDB (`src/infrastructure/mongo`: un `findOneAndUpdate` protegido con `$expr`, relay del outbox por
change streams) corre 23 tests sobre un `mongod` real (`npx vitest run test/mongo`), incluida una carrera de 300 peticiones.

## Ejecutar

Requisitos: Node ≥ 24, Python 3.12, `uv` (para la suite de conformidad). Sin Docker.

```sh
make setup        # npm ci, fija r1-aforo-spec en .aforo-spec, activa los git hooks
make up           # modo test en http://127.0.0.1:20380 (store en memoria, reloj fijo)
make seed         # reinicia la instancia al seed del contrato
make test         # Vitest con el umbral de cobertura
make ci           # la validación local completa
make e2e          # perfil completo de conformidad
```

La configuración viene del entorno: `AFORO_TEST_MODE`, `AFORO_CLOCK_FIXED` (solo en modo test), `AFORO_PORT`
(por defecto 20380), `AFORO_ADDR` (por defecto 127.0.0.1), `AFORO_WEBHOOK_SECRET_KEY`,
`AFORO_JWT_PRIVATE_KEY_FILE`, `AFORO_TRUSTED_PROXIES`. El modo test se niega a escuchar fuera de loopback.

## Arquitectura

Hexagonal, con NestJS solo en el borde:

- `src/domain`: reglas puras (decisión de reserva, ventanas, ETag, cursores, CSV, iCal, JSON Patch).
- `src/application`: casos de uso sobre puertos (`Clock`, `Store`, `Notifier`, `TokenIssuer`, …).
- `src/infrastructure`: store en memoria, tokens ES256 con `jose`, `argon2id`, contrato con Ajv, despachador de webhooks.
- `src/http`: las rutas Fastify registradas en la aplicación Nest, problemas, rate limits, i18n.

Decisiones: [docs/adr](docs/adr/). Revisiones: [docs/reviews](docs/reviews/). Bitácora: [devlog](devlog/) y
[docs/development-report.md](docs/development-report.md).

## Licencia

MIT
