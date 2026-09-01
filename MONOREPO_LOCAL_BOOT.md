# IBT HIS Platform — Local Boot

Guía canónica para levantar el monorepo en desarrollo local de forma reproducible.

**Producto:** IBT HIS Platform  
**Repo:** `ibt-his/ibt-his-platform`  
**Puertos canónicos:** web `3001` · API `3004`

## Prerequisites

| Tool | Version / notes |
|------|-----------------|
| Bun | `1.3.12+` (pin en `packageManager`; `1.4.x` verificado) |
| Git | SSH access to `ibt-his/ibt-his-platform` |
| Network | Required on first `bun run seed` (SISPRO catalog sync) |
| Docker | Optional — only for RustFS/S3 (`docker compose up`) if you need document attachments |

Node is not required to run the stack (Bun is the runtime). Turbo is installed via `bun install`.

## 1. Clone and install

```bash
git clone git@github.com:ibt-his/ibt-his-platform.git
cd ibt-his-platform
bun install
```

## 2. Environment

```bash
cp .env.example apps/server/.env
cp .env.example apps/web/.env
```

Edit both files:

**Required (server — `apps/server/.env`)**

| Variable | Example | Notes |
|----------|---------|-------|
| `BETTER_AUTH_SECRET` | ≥32 chars | Do not use the placeholder in shared environments |
| `BETTER_AUTH_URL` | `http://localhost:3004` | |
| `CORS_ORIGIN` | `http://localhost:3001` | |
| `DATABASE_URL` | `file:../../local.db` | SQLite file at repo root |
| `GOOGLE_GENERATIVE_AI_API_KEY` | placeholder OK for core boot | Real key needed for medical agent/chat |
| `FIREWORKS_API_KEY` | placeholder OK for core boot | Same as above |
| `S3_*` | defaults in `.env.example` | Needed for binary attachments; agenda/EMR work without live S3 |

**Required (web — `apps/web/.env`)**

| Variable | Example |
|----------|---------|
| `VITE_SERVER_URL` | `http://localhost:3004` |

Minimal append for web after copy:

```bash
echo 'VITE_SERVER_URL=http://localhost:3004' >> apps/web/.env
```

Ensure `BETTER_AUTH_SECRET` in `apps/server/.env` has at least 32 characters.

## 3. Database

Local mode uses **SQLite via libSQL/Drizzle**. `bun run db:local` (Turso CLI) is **optional** and not required when `DATABASE_URL=file:…`.

```bash
bun run db:push
```

This creates/updates `local.db` at the repository root.

Migrations: `bun run db:migrate` / `db:generate` are available for schema evolution; for a fresh local boot, `db:push` is the documented path.

## 4. Seed (synthetic data)

```bash
bun run seed
```

- Creates RBAC matrix, SISPRO reference catalogs (network), synthetic patients, appointments, encounters, RIPS demo data.
- Re-run with clean DB if needed: remove `local.db*` then `db:push` + `seed`, or use the seed `--clean` flag when supported by the script.
- Audit chain may log `UNIQUE constraint` warnings during heavy seed; the seed still completes if you see `Seed completed successfully!`.

### Synthetic credentials (local only)

Password for all seed users: `IbtHis2026!`

| Role | Email |
|------|-------|
| Admin (multi-role) | `seed@ibt-his.local` |
| Physician | `physician@ibt-his.local` |
| Nurse | `nurse@ibt-his.local` |
| Reception | `reception@ibt-his.local` |
| Scheduling admin | `scheduling@ibt-his.local` |
| Billing | `billing@ibt-his.local` |
| Auditor | `auditor@ibt-his.local` |
| Security admin | `security-admin@ibt-his.local` |
| Support | `support@ibt-his.local` |
| Patient portal | `patient-portal@ibt-his.local` |

Do not use real patient PHI in local seed data.

## 5. Run

```bash
bun run dev
```

| Surface | URL |
|---------|-----|
| Web | http://localhost:3001 |
| API health | http://localhost:3004/ → `OK` |
| Auth | http://localhost:3004/api/auth/* |
| oRPC | http://localhost:3004/rpc/… |
| OpenAPI reference | http://localhost:3004/api-reference |

Optional:

```bash
bun run dev:web
bun run dev:server
```

## 6. Verify

```bash
bun run check-types
bun run build
(cd packages/api && bun test --env-file=../../apps/server/.env)
```

Lint (`bun run check` / ultracite) may report pre-existing findings; they do not block local boot.

## 7. Optional — object storage

For patient document upload/download:

```bash
docker compose up -d
```

Uses RustFS on `:9000` / console `:9001` with bucket `ibt-his-platform`.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| Env validation fails on start | Secret under 32 chars or missing vars | Align with `.env.example` + `@ibt-his-platform/env` |
| Seed hangs / fails on SYNC | No network to SISPRO | Retry online; offline seed of catalogs is not supported yet |
| Port in use | Another process on 3001/3004 | Stop conflicting process |
| Auth works but chat fails | Placeholder AI keys | Set real `GOOGLE_*` / `FIREWORKS_*` |
| Attachments fail | S3/RustFS down | `docker compose up -d` or skip document features |
| Wrong README ports | Stale Better-T-Stack defaults | Use **3001 / 3004** (this guide) |

## Out of scope for this boot

- Keycloak / institutional IdP
- Production deploy
- Replacing the current Preview stack
- Porting P0/P1 Admisión Perú flows
