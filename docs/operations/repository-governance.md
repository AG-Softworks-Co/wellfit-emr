# Repository governance — ibt-his-platform

**Repo:** [ibt-his/ibt-his-platform](https://github.com/ibt-his/ibt-his-platform)  
**Default branch:** `main`  
**Last updated:** 2026-09-01 (review reconciliation — Andrés Olivares)  
**Verified against GitHub API:** 2026-09-01 — see [branch-protection.snapshot.json](./branch-protection.snapshot.json)

## Purpose

Define how changes reach `main`: review, ownership, CI expectations, bypass policy, and emergency procedure. This document reflects **GitHub settings as configured**, not aspirational policy.

### Document freshness

This is a **verified-at-date snapshot**, not continuously enforced. Settings can change in GitHub without this file updating. When branch protection changes, update this doc and `branch-protection.snapshot.json` in the same PR.

**Follow-up (non-blocking):** when CI workflows land, add a job that diffs live protection API output against the snapshot to detect drift automatically.

## Branch protection (`main`)

| Setting | Value |
|---------|-------|
| Pull request required | **Yes** |
| Required approving reviews | **1** |
| CODEOWNER review required | **Yes** |
| Dismiss stale approvals on new push | **Yes** |
| Require approval on last push | **No** (stale dismiss covers re-review after push) |
| Require conversation resolution | **Yes** |
| Required status checks | **`typecheck`, `test`, `build`** |
| Require branch up to date | **No** (`strict: false`) |
| Force push | **Blocked** |
| Branch deletion | **Blocked** |
| Linear history | **Not required** |
| Signed commits | **Not required** |
| Enforce for administrators | **Yes** |

### Direct push vs unreviewed merge

| Path to `main` | Blocked? | Notes |
|----------------|----------|-------|
| Direct git push | **Yes** | `enforce_admins: true` — admins included |
| Force push / delete branch | **Yes** | |
| Merge PR with 0 approvals | **Yes** for `@JhojanOlivarez` and others | Normal CODEOWNER path |
| Merge PR with 0 approvals | **No** for `@eXterno01` | `bypass_pull_request_allowances` waives **PR review requirement, including CODEOWNER** |

With **no required status checks**, the `@eXterno01` bypass is currently an **unverified path to `main`**: code can land without human review and without CI. That is not a silent *push*, but the practical outcome — unreviewed code on `main` — is what reviewers should assume this hatch can produce.

**Asymmetry (intentional):** institutional/consultor lane (`@eXterno01`) can merge unreviewed; technical code owner (`@JhojanOlivarez`) cannot. Bootstrap/governance escape hatch — use only for documented emergencies, not routine feature work.

## CODEOWNERS

File: [`.github/CODEOWNERS`](../../.github/CODEOWNERS)

| Role | GitHub | Responsibility |
|------|--------|----------------|
| Technical code owner | `@JhojanOlivarez` (Andrés Olivares) | Primary review, domain/API/DB/scheduling |
| Institutional / consultor | `@eXterno01` (Hernán Castro) | Governance, cross-cutting review, bypass allowance |
| Product leadership | `@externo02-ibtgroup` (Álvaro López) | Maintain; path rules to refine |

Current pattern: `/.github/` and `*` → both `@JhojanOlivarez` and `@eXterno01`. Any change requires at least one CODEOWNER approval (Andrés or Hernán on owned paths).

### High-risk paths (review focus)

Even with catch-all ownership, treat these as **elevated scrutiny** in review:

| Area | Paths |
|------|-------|
| DB migrations | `packages/db/src/migrations/`, `packages/db/src/schema/` |
| Auth / AuthZ | `packages/auth/`, `packages/api/src/security/` |
| Scheduling domain | `packages/api/src/routers/scheduling.ts`, `packages/api/src/scheduling/` |
| Contracts / env | `packages/env/`, Zod router inputs |
| Governance / CI | `.github/`, future `.github/workflows/` |
| Regulatory corpus | `docs/regulatory/` |

Granular CODEOWNERS per path may be added later without increasing required approval count.

## CI gates

**Current state:** `.github/workflows/ci.yml` runs `typecheck`, `test` and `build` on every PR and on push to `main`. The three are **required** on `main` — enabled only after they existed and had passed, per the rule below.

`strict` is **false**: a PR does not have to be up to date with `main` to merge. With `strict: true` every PR would need a rebase each time `main` moves, which for a team this size costs more than it protects. Revisit if two PRs ever break each other by landing out of order.

**Rule:** never mark a check required before its workflow exists and has passed on `main` and on open PRs — a required check with no workflow blocks every legitimate merge.

**Note on `@eXterno01`'s bypass:** it waives the *review* requirement, not status checks. A bypassed merge still has to pass `typecheck`, `test` and `build`. That narrows the unreviewed path documented above: it is no longer also unverified.

### Local / pre-merge verification (contributor contract)

Until CI is wired, PR authors and reviewers should confirm locally:

```bash
bun run check-types
bun run build
cd packages/api && bun --env-file=../../apps/server/.env test
```

Optional: `bun run check` (Biome/ultracite), `bun run db:migrate` when migrations change.

### Planned CI (follow-up mission)

Recommended first workflow checks (stable names before marking required):

1. `check-types` (turbo)
2. `build` (turbo)
3. `test` (API with committed `.env.test` or CI env injection)
4. `lint` / `ultracite check`
5. Migration smoke (forward only on ephemeral DB)

Do **not** enable required checks until workflows exist and pass consistently on `main` and open PRs.

## Test / environment contract

API tests import `@ibt-his-platform/env/server` transitively (e.g. via `context.ts`). Running `bun test` **without** env vars fails with `Invalid environment variables`.

| Aspect | Status |
|--------|--------|
| CI affected | **No** (no CI yet) |
| Reproducible | **Yes** — missing `apps/server/.env` or `--env-file` |
| Repo config issue | **Harness gap** — `test` script does not load env file (unlike `seed`) |
| Local only | **Yes** |

**Follow-up:** separate mission to add `.env.test` + update `packages/api` test script; do not gate `main` on full API suite until CI env is deterministic.

## Merge strategy

| Method | Allowed | Recommendation |
|--------|---------|----------------|
| Squash merge | Yes | **Preferred** for feature PRs — one commit per change, clear PR link |
| Merge commit | Yes | Acceptable for multi-commit PRs when history matters |
| Rebase merge | Yes | Optional; linear history not enforced |

Default reviewer workflow: squash after CODEOWNER approval and conversation resolution.

## Collaborators and teams

| Actor | Role |
|-------|------|
| `JhojanOlivarez` | Admin |
| `eXterno01` | Admin + review bypass allowance |
| `externo02-ibtgroup` | Maintain |
| Team `ibt-his-platform` | Push |
| Team `ibt-his-leads` | Maintain |

## Bypass policy

| Bypass type | Who | Scope | Risk / principle |
|-------------|-----|-------|------------------|
| PR review (incl. CODEOWNER) | `eXterno01` | Waives required approving reviews and CODEOWNER requirement on merge | **Unreviewed merge to `main` possible**; with no CI checks, also **unverified**. Governance/bootstrap only; auditable via PR body or incident doc |
| Direct push | — | Blocked for everyone incl. admins | `enforce_admins: true` |
| Required status checks | — | Not bypassable by anyone | `typecheck`, `test`, `build` apply to every merge, review bypass included |

Removing admin access or bypass requires **HITL** (Hernán + Andrés + Álvaro as applicable).

## Emergency procedure

1. **Production incident / hotfix:** open PR from branch; request expedited review from `@JhojanOlivarez`. If truly blocked and time-critical, `@eXterno01` may use review bypass **only** with post-incident PR or revert plan documented in an issue in this repo.
2. **Branch protection misconfiguration:** restore from **in-repo** [branch-protection.snapshot.json](./branch-protection.snapshot.json) via org admin API (`PUT .../branches/main/protection`). A secondary offline backup copy may exist in bootstrap rollback bundles (may be unreachable during an incident).
3. **CI outage after checks enabled:** temporarily disable failing required check name in GitHub settings (admin); file issue to fix workflow; re-enable within 24h.

## Change log

| Date | Change |
|------|--------|
| 2026-09-01 | Required status checks enabled on `main`: `typecheck`, `test`, `build` (`strict: false`); snapshot updated |
| 2026-09-01 | Review reconciliation (#9): bypass asymmetry documented; in-repo `branch-protection.snapshot.json`; freshness note |
| 2026-09-01 | End-of-day hardening: `enforce_admins`, `required_conversation_resolution`; governance doc added |
| 2026-09-01 | Genesis bootstrap: CODEOWNERS, PR + CODEOWNER review, force/delete blocked, `eXterno01` bypass |
