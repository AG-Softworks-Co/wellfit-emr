# Contributing to IBT HIS Platform

Thank you for contributing. This monorepo uses **Bun**, **Turborepo**, **oRPC**, and **Ultracite** (Biome).

## Development basics

```bash
bun install
bun run dev          # apps as configured in turbo
bun run check-types
bun x ultracite check
```

See [`AGENTS.md`](./AGENTS.md) for architecture, routers, and project conventions.

## Security (Issue #2)

Clinical authorization is **server-enforced**. The web UI only hides navigation and actions; never rely on UI checks alone.

### Permission matrix

- Human-readable matrix: [`docs/governance/security-rbac-matrix.md`](docs/governance/security-rbac-matrix.md)
- Source of truth in code: `packages/api/src/security/permissions.ts`

### RBAC database sync

After changing `packages/api/src/security/permissions.ts` (roles or permission codes), sync catalog tables from the matrix:

```bash
bun run sync-rbac
# or
cd packages/api && bun --env-file=../../apps/server/.env run sync-rbac
```

This idempotently upserts `permission`, `clinical_role`, and `role_permission`. `bun run seed` also runs the sync at startup. Validate with:

```bash
cd packages/api && bun --env-file=../../apps/server/.env test src/security/rbac-sync.test.ts
```

### Security tests

Run before opening a PR that touches API auth, routers, or Hono PHI routes:

```bash
cd packages/api && bun test src/security/
cd apps/server && bun test src/security/hono-security.test.ts
```

Integration-style coverage lives in `packages/api/src/security/integration/authorization.integration.test.ts`.

### New oRPC endpoints

1. Choose the narrowest procedure helper from `packages/api/src/security/procedures.ts`:
   - `permissionProcedure('resource.action')` — permission only
   - `patientScopedProcedure('patients.read' | …)` — requires `patientId` in input (after `.input()`)
   - `encounterScopedProcedure` — requires `encounterId`
   - `siteScopedProcedure` — site-scoped lists
2. Do **not** add PHI read/write/list handlers on `protectedProcedure` alone (session only).
3. For privileged actions (`rips.export`, `support.impersonate`, `ihce.export`), call `requireMfaForPrivilegedAction` where existing routers do.
4. List endpoints that return PHI must require `patientId` or `encounterId` (or `siteId` for encounters / `patients.list`) — see `patients.list` (`requirePatientListScope` + care-site filter), `encounters.list`.
5. Update [`docs/governance/security-rbac-matrix.md`](docs/governance/security-rbac-matrix.md) if you add roles or permissions.

### New Hono routes (upload, download, streaming)

Use `apps/server/src/security/hono-security.ts` (`requireHonoAuthenticatedContext`, `requireHonoPatientAccess`, etc.) and set an `accessChannel` consistent with `packages/api/src/security/access-context.ts`.

### Governance docs

Risk and compliance mapping: `docs/governance/risk-register.md`, `docs/governance/compliance-matrix.md`.
