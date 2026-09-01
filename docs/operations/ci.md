# CI — GitHub Actions baseline

Workflow: [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)

## Triggers

- `pull_request` → `main`
- `push` → `main`

## Jobs (check names)

| Job | Command |
|-----|---------|
| `typecheck` | `bun run check-types` |
| `test` | `bun run test` |
| `build` | `bun run build` |

Lint (`bun run check`) is **not** a required gate — pre-existing debt on `main` would block merges.

## Test environment

Tests load [`apps/server/.env.test`](../../apps/server/.env.test): synthetic placeholders safe for CI (no real API keys). The `test` script copies it to `apps/server/.env` for `db:push`, then runs the API suite.

Fresh checkout:

```bash
bun install
bun run test
```

Local dev may continue using `apps/server/.env` from [`.env.example`](../../.env.example).

## Required checks

Enable on `main` only after at least one green workflow run. Check names must match GitHub exactly: `typecheck`, `test`, `build`.
