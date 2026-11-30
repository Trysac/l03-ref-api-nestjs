# ADR-0004: Toolchain without Docker (Node 26, npm, Biome, mongodb-memory-server)

- Status: accepted (revisable-por-miguel)
- Date: 2026-11-30

## Context
- Protocol §3.0 forbids Docker. The machine has Node 26.13.0 and npm 11.20.0; `pnpm` via corepack is broken
  and a global install would change the machine (protocol §3.5).
- The sheet names Node 24 LTS, pnpm, Biome or ESLint+Prettier (decide in E1).

## Decision
- Node ≥ 24 (`engines`), developed and tested on 26.13.0; npm with a committed `package-lock.json`.
- Biome for format and lint (one tool, fast); `tsc --noEmit` strict with `noUncheckedIndexedAccess`.
- Vitest with `--maxWorkers=2` and v8 coverage. SWC (`unplugin-swc`) for Nest decorator metadata in tests.
- Real `mongod` for the Mongo slice through `mongodb-memory-server` (downloads the official binary into the
  user cache, runs a one-node replica set, no Docker). If the download fails the slice is skipped with a count.

## Alternatives
- pnpm through `npx pnpm`: works, but two package managers in one repo with no gain here.
- ESLint + Prettier: more rules, two tools, slower.

## Consequences
- + Nothing global changes; `npm ci` reproduces the tree.
- − Node 26 is "current", not LTS: the Docker image pins `node:24-alpine` (docker phase).
