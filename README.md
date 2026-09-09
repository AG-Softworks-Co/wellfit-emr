# IBT HIS Platform

Historia clínica electrónica y sistema de información hospitalaria **canonizado a
normativa peruana**: agenda y admisión, urgencias con triaje, hospitalización con
censo de camas, traspaso de responsabilidad entre servicios, y las barreras
clínicas que impiden prescribir contra una alergia declarada.

## Por dónde empezar

| Si quiere saber… | Lea |
|---|---|
| **qué hace el sistema hoy**, con qué evidencia y qué no está probado | [`docs/estado-del-sistema.md`](docs/estado-del-sistema.md) |
| **qué falta y en qué orden** | [`docs/plan-de-trabajo.md`](docs/plan-de-trabajo.md) |
| **continuar en otra sesión o con otro agente** | [`docs/prompt-de-continuidad.md`](docs/prompt-de-continuidad.md) |
| **cómo levantarlo en local** | [`MONOREPO_LOCAL_BOOT.md`](./MONOREPO_LOCAL_BOOT.md) |
| **por qué algo es como es** (historial de decisiones) | [`AGENTS.md`](./AGENTS.md) |
| las reglas que el dominio no puede romper | [`docs/governance/invariantes-clinicas.md`](docs/governance/invariantes-clinicas.md) |

---

Construido sobre [Better-T-Stack](https://github.com/AmanVarshney01/create-better-t-stack): React, TanStack Router, Hono, oRPC.

## Features

- **TypeScript** - For type safety and improved developer experience
- **TanStack Router** - File-based routing with full type safety
- **TailwindCSS** - Utility-first CSS for rapid UI development
- **Shared UI package** - shadcn/ui primitives live in `packages/ui`
- **Hono** - Lightweight, performant server framework
- **oRPC** - End-to-end type-safe APIs with OpenAPI integration
- **Bun** - Runtime environment
- **Drizzle** - TypeScript-first ORM
- **SQLite/Turso** - Database engine
- **Authentication** - Better-Auth
- **Turborepo** - Optimized monorepo build system

## Getting Started

Canonical local boot (env, DB, seed, credentials, troubleshooting):

→ **[MONOREPO_LOCAL_BOOT.md](./MONOREPO_LOCAL_BOOT.md)**

Quick path:

```bash
bun install
cp .env.example apps/server/.env
cp .env.example apps/web/.env
# Set BETTER_AUTH_SECRET (>=32 chars). Ensure VITE_SERVER_URL=http://localhost:3004 in apps/web/.env
bun run db:push
bun run seed
bun run dev
```

- Web: [http://localhost:3001](http://localhost:3001)
- API: [http://localhost:3004](http://localhost:3004)

## Database Setup

This project uses SQLite (libSQL) with Drizzle ORM.

1. Configure `DATABASE_URL` in `apps/server/.env` (default `file:../../local.db` creates `local.db` at repo root).
2. Apply schema:

```bash
bun run db:push
```

3. Optional: `bun run db:local` starts a Turso local process — **not required** for file-based SQLite.

4. Load synthetic demo data:

```bash
bun run seed
```

Seed users and password are listed in [MONOREPO_LOCAL_BOOT.md](./MONOREPO_LOCAL_BOOT.md).
## UI Customization

React web apps in this stack share shadcn/ui primitives through `packages/ui`.

- Change design tokens and global styles in `packages/ui/src/styles/globals.css`
- Update shared primitives in `packages/ui/src/components/*`
- Adjust shadcn aliases or style config in `packages/ui/components.json` and `apps/web/components.json`

### Add more shared components

Run this from the project root to add more primitives to the shared UI package:

```bash
npx shadcn@latest add accordion dialog popover sheet table -c packages/ui
```

Import shared components like this:

```tsx
import { Button } from "@ibt-his-platform/ui/components/button";
```

### Add app-specific blocks

If you want to add app-specific blocks instead of shared primitives, run the shadcn CLI from `apps/web`.

## Project Structure

```
ibt-his-platform/
├── apps/
│   ├── web/         # Frontend application (React + TanStack Router)
│   └── server/      # Backend API (Hono, ORPC)
├── packages/
│   ├── ui/          # Shared shadcn/ui components and styles
│   ├── api/         # API layer / business logic
│   ├── auth/        # Authentication configuration & logic
│   └── db/          # Database schema & queries
```

## Available Scripts

- `bun run dev`: Start all applications in development mode
- `bun run build`: Build all applications
- `bun run dev:web`: Start only the web application
- `bun run dev:server`: Start only the server
- `bun run check-types`: Check TypeScript types across all apps
- `bun run db:push`: Push schema changes to database
- `bun run db:generate`: Generate database client/types
- `bun run db:migrate`: Run database migrations
- `bun run db:studio`: Open database studio UI
- `bun run db:local`: Start the local SQLite database
