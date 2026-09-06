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

**If you already have a `local.db` from before September 2026**, it predates
`0015_naive_doctor_faustus.sql` (allergy check), `0016_free_tyrannus.sql`
(interaction check) and `0017_fantastic_avengers.sql` (maximum daily dose), and
`medication_order` will be missing twelve columns. `db:push` adds them, but it
does **not** run the migrations' backfill: prescriptions written before each
check existed stay at the column default, which for allergy and interaction is
`clear` — claiming a verification that never happened. Apply the migrations
instead, or run the backfill by hand:

```sql
UPDATE medication_order
SET allergy_check_status = 'unverifiable',
    allergy_check_detail = 'Prescrita antes de que existiera la comprobacion de alergia.'
WHERE allergy_check_detail IS NULL;

UPDATE medication_order
SET interaction_check_status = 'unverifiable',
    interaction_check_detail = 'Prescrita antes de que existiera la comprobacion de interacciones.'
WHERE interaction_check_detail IS NULL;

UPDATE medication_order
SET max_dose_check_detail = 'Prescrita antes de que existiera la comprobacion de dosis maxima y sin posologia estructurada.'
WHERE max_dose_check_detail IS NULL;
```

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

**Hot reload does not always pick up new files.** `bun run --hot` reloads edits
to modules already in the graph, but a **new** module or a **new oRPC route**
may not register until the API process restarts. The tell is a `404` on a route
you just added while an existing route on the same router answers `401`:

```bash
curl -s -X POST http://localhost:3004/rpc/<router>/<newProcedure>   -H 'Content-Type: application/json' -d '{}'
```

`404` means the server is running older code — restart it. `401` means the route
is registered and you simply are not authenticated.

## 6. Verify

```bash
bun run check-types
bun run build
bun run test
```

`bun run test` is the canonical form: it runs the suite against
`apps/server/.env.test` (`local.test.db`). Do **not** run the suite with
`--env-file=../../apps/server/.env` — that points `DATABASE_URL` at the
development database, which is not what the suite expects. If the test database
schema is behind, use the CI form, which pushes it first:

```bash
bun run test:ci
```

Expected as of this guide: **934 passing, 0 failing, 82 files**.

### End-to-end walkthroughs

`bun test` always substitutes something — the database, the session or the
transport. The E2E walkthroughs substitute nothing: they sign in for real, speak
HTTP to `:3004` and write to `local.db`. That is the only way to confirm a
clinical rule reaches the screen where prescribing happens instead of stopping
at the layer that declares it.

They need the stack running, so they are **not** part of `bun test`:

```bash
bun run dev                        # one terminal
cd packages/api && bun run e2e     # another
```

Exit code is non-zero if any check fails, so it works as a gate and not only as
a report. Walkthroughs live in `packages/api/src/e2e/`. Add one by exporting a
scenario and registering it in `run.ts`. Point them elsewhere with `E2E_API_URL`.

Fifteen walkthroughs, **175 checks** as of this guide. **Every declared invariant
— R—01 through R—10 — is now exercised against the real stack**, not only by
tests that substitute the database or the context:

| Walkthrough | Covers |
|-------------|--------|
| `clinical-journey` | Admission to discharge: create patient, schedule, confirm, arrival, encounter, diagnosis, correction with a reason, discharge, audit |
| `appointment-boundary` | **R—01** — an appointment carries no clinical data. Half its checks are the opposite: legitimate administrative notes must *not* flag |
| `encounter-transfer` | **R—02** — a transfer never closes an encounter |
| `medication-dispense` | **R—03** — a return needs a typed clinical cause |
| `admission-and-practitioner` | **R—04** — admitting changes the level of care, not the episode · **R—05** — rescheduling onto a service-level slot does not strip the practitioner |
| `billing-link` | **R—06** — billing derives from the clinical act |
| `allergy-check` | **R—08** — no prescribing against a documented allergy unjustified |
| `allergy-recoding` | Closes the loop R—08 left open on purpose: a free-text allergy is declared unverifiable, the drug goes through, recoding it to an ATC group makes the *same* prescription get refused. Also covers the answer the real data demanded — an allergen that is not a drug (dust mites) is reclassified instead of forced into a group |
| `emergency-triage` | Emergency: a patient triaged **I** who arrived *after* one triaged **III** comes out ahead; care cannot start on an unclassified episode, nor twice; the board keeps whoever is being seen but stops counting them as waiting |
| `interaction-check` | **R—09** — no prescribing against a severe interaction unjustified |
| `max-dose-check` | **R—10** — no prescribing above the daily ceiling unjustified |
| `agenda-slots` | A booked slot stops being offered and the server refuses a second booking; optimistic locking rejects a stale timestamp; cancelling republishes the slot. Also the boundary: the agenda master administers schedules but **cannot book a patient** — that is admission's job |
| `agenda-advanced` | What the agenda does when it is full: **overbooking** (reception's permission, not the agenda master's; counts the real clashes; still refuses to double-book the same patient at the same hour), **series** (previewing changes nothing, booking shares one `seriesId`, dates without a slot are reported instead of invented), the **waitlist** (no duplicate entries for the same person and site), and **schedule blocks** |
| `census-beds` | Beds: occupied + available = capacity in every unit, the bed follows the patient on transfer and is released on discharge, and **a bed already taken cannot be assigned to a second patient** |
| `access-boundaries` | Deny-by-default: no session, wrong role, anti-enumeration, list scope |

R—07 (immutable, auditable records) is exercised inside `clinical-journey`:
correcting a diagnosis without a reason is refused, and the corrected record
keeps its history.

**Idempotence is measured, not assumed.** Counting rows before and after a full
run, the database comes back identical except for three things the model itself
forbids deleting:

- **four stay-period rows** — the transfers genuinely happened (R—07),
- **two cancelled appointments** — `appointments` exposes no `delete` either; a
  cancelled appointment is a fact, and erasing it would leave the agenda
  counting wrong,
- **the audit events** — append-only by design; that is the point,
- **resolved allergies** — `clinicalRecords` exposes no `deleteAllergy`, and
  rightly so: a recorded allergy is clinical history (R—07). The recoding
  walkthrough resolves the ones it creates instead. A resolved allergy takes no
  part in any check, so the run stays repeatable; what remains is an inactive
  record, and that is declared residue, not hidden residue.

Patients, encounters, orders, dispenses, returns, billing lines, diagnoses,
procedures and availability slots all return to their starting counts. Two
consecutive runs give 175/175, with triage
assessments, encounters, active allergies, occupied beds and free slots back at
their starting counts — the block walkthrough **releases the exception it
creates**, because blocking one day removes 168 slots from the seeded grid and
leaving it in place would eat a day of agenda per run until the other
walkthroughs found none — and **zero orphan beds**, meaning no bed left marked
occupied by an encounter that no longer exists.

**Assert the reason, not just the rejection.** `expectRejected` takes an
optional expected message. Without it a malformed call gets rejected by the
schema («Input validation failed») and the check goes green **without ever
reaching the rule it claims to test** — it would survive the day that rule is
deleted. That happened twice while these walkthroughs were being written. Pass
the reason whenever the rejection has a specific one to defend.

These walkthroughs are not ceremony. `billing-link` found that **no real role
could create a billing line**: `billingItems.create` demanded encounter *write*
access, which needs `patients.write` and `encounters.write`; the billing role has
neither, and the role that has them lacks `billing.write`. Only the seed's
multi-role demo account could bill, and since the seed writes billing rows
straight to the database, nobody had noticed. Unit tests could not have found it
— they build the actor by hand.

Lint (`bun run check` / ultracite) reports pre-existing findings across the repo
that do not block local boot. To see only what *you* changed:

```bash
bunx ultracite check $(git diff --name-only --diff-filter=ACM | grep -E '\.tsx?$')
```

**Line endings:** the repo is LF and Biome enforces it. Editing a file with a
tool that rewrites it as CRLF turns a ten-line change into a whole-file diff.
If `git diff --stat` shows a file you barely touched with hundreds of changed
lines, that is the cause:

```bash
perl -pi -e 's/
/
/' <file>
```

## 7. Clinical safety checks on prescription

Added September 2026. Two checks run on every prescription — **allergy** and
**interaction**. They are the only clinical rules in the stack that **reject a
write from a screen a clinician uses every day**, so it is worth knowing how they
behave before you touch prescribing, allergies or the CUM catalog.

Both share one shape, and it is the point of the design: **the check has three
outcomes, not two.** «No warning» is only ever presented as safety when the
system actually compared something. Otherwise it says so.

### Allergy — what it does

| Result | When | What the system does |
|--------|------|----------------------|
| `clear` | Prescription has an ATC code, and no active allergy matches its group | Saves normally |
| `conflict` → stored as `overridden` | The prescribed ATC falls in a group the patient has an active allergy to | **Rejects** with `CONFLICT`; only a written clinical justification lets it through, and both the rejection and the override are recorded in the audit chain |
| `unverifiable` | Prescription has no ATC, or the allergy is free text from before this coding | Saves, but **marked as not verified** with the reason — the absence of a warning is never presented as safety |

The comparison is **ATC level 4** (`J01C`), not level 5. The catalog itself
codes «Penicilina G Benzatínica 1.200.000 U.I.» as `J01CE01` in one entry and
`J01CE08` in another; at level 5 an allergy would miss half the presentations of
the same drug.

### Interaction — what it does

| Result | When | What the system does |
|--------|------|----------------------|
| `clear` | Both the prescribed drug and every active one are in the catalog's **covered groups**, and no pair is declared | Saves normally — and here `clear` is a real claim, because someone reviewed those groups |
| `flagged` | A declared pair of **moderate** severity | Saves, with the interaction recorded on the order |
| `flagged` → stored as `overridden` | A declared pair of **high** severity | **Rejects**; only a written clinical justification lets it through, recorded in the audit chain |
| `unverifiable` | The prescribed drug or an active one falls outside the catalog's covered groups, or has no ATC | Saves, **marked as not verified** with the reason |

Interactions are compared against the patient's active medication across **all**
encounters, not just the current one: an interaction does not stop existing
because the two drugs were prescribed on different visits.

Only **high** severity blocks. Blocking moderate ones too — an NSAID on top of
an ACE inhibitor is half of primary care — would turn the barrier into a daily
formality, and a daily formality gets dismissed unread; the attention the high
ones need would be spent already.

> **The catalog is not a clinical knowledge base.** It is eleven ATC pairs of
> broad consensus, declared so the mechanism exists and can be exercised. Every
> entry carries `reviewedBy: null` — **proposed, not validated**. A pharmacist or
> physician has to sign them before this means anything in production, and a test
> asserts they are all still unsigned so nobody forgets. Widening it means adding
> to `COVERED_GROUPS` **and** the pairs: adding pairs alone leaves groups that
> look checked and are not.

### Where it lives

| Piece | File |
|-------|------|
| Allergy: pure logic (three results, override validation, labels) | `packages/api/src/clinical/allergy-check.ts` |
| Allergen catalog derived from `CatalogoCUMs` | `packages/api/src/clinical/atc-allergen-groups.ts` |
| Interaction: pure logic | `packages/api/src/clinical/interaction-check.ts` |
| Interaction pairs and declared coverage | `packages/api/src/clinical/interaction-catalog.ts` |
| Shared: name normalisation and de-duplication | `packages/api/src/clinical/text.ts` |
| Enforcement on the write path | `packages/api/src/routers/medication-orders.ts` |
| Enforcement on the AI chat path (refuses, cannot override) | `packages/api/src/ai/agent.ts` |
| Allergen picker endpoint | `ripsReference.listAllergenGroups` |
| Capture screen | `apps/web/.../encounters/-components/allergies-tab.tsx` |
| Prescription screen (conflict panel) | `apps/web/.../medication-orders/index.tsx` |

### Exercising them locally

1. Sign in as `physician@ibt-his.local`, open any in-progress encounter.
2. **Alergias** tab → *Agregar alergia*. Type `penicilina` in **Alérgeno**; pick
   **Penicilinas · J01C**. Criticality *Alta*, reaction `anafilaxia`.
3. **Medicamentos** tab → *Nueva prescripción*. Search the CUM catalog for
   `PENICILINA G BENZATINICA` and pick any entry; the ATC autofills from
   `Extra_II`.
4. Fill the remaining required fields and submit. Expected: a persistent red
   panel — not a toast — naming the group, plus a required **Justificación
   clínica** field, and the submit button relabelled *Prescribir pese a la
   alergia*.
5. Write a real justification (15 characters minimum; `ok` is rejected) and
   submit. The prescription saves with `allergy_check_status = 'overridden'`.

To see the interaction check instead, prescribe an NSAID (search the CUM catalog
for `IBUPROFENO 400`) to a patient who already has an anticoagulant active. The
panel names each interacting drug **once** — two active prescriptions of the same
drug are one interaction, not two.

Or run both walkthroughs unattended:

```bash
cd packages/api && bun run e2e
```

Check the acts it left behind:

```sql
SELECT sequence_number, action_code, result_code, reason_code
FROM audit_event
WHERE action_code LIKE '%allergy%'
ORDER BY sequence_number;
```

You should see `medication_order.allergy_conflict.denied` for each blocked
attempt and `medication_order.allergy_conflict.overridden` for the one that went
through, the latter carrying prescriber, drug, allergy and justification.

### One warning, one line

Both checks de-duplicate what they print, and it matters more than it sounds.
A patient with nine active gentamicin orders produced nine identical lines; an
allergy recorded twice produced the same sentence twice; `Ibuprofeno` and
`IBUPROFENO` came out as two drugs. None of that adds information — it lengthens
the warning, which is the surest way to get it dismissed unread, and a warning
that goes unread is the problem these checks exist to solve.

`normalizeForComparison` and `uniqueBy` in `clinical/text.ts` are the single
place that decides when two things are the same thing. Use them for any new
warning rather than writing the loop again: the four hand-rolled versions this
replaced had already drifted.

### Things that will bite you

- **The allergen catalog is cached per API process.** Deriving the 234 ATC
  subgroups aggregates ~166k rows and takes ~0.8 s, so it is built once and kept
  in memory. `ripsReference.syncTable` / `syncAll` invalidate it; changing
  `rips_reference_entry` by any other means (direct SQL, a fresh `seed`) does
  **not** — restart the API.
- **Allergies recorded before this change are free text** and therefore
  unverifiable. They still display, the screen says they are not checked, and
  they must be re-coded by hand. There is no automatic migration: guessing an
  ATC group from a typed word is exactly the unreliable matching this design
  rejected.
- **Max daily dose is not implemented, and cannot be yet.** It needs a daily
  dose, and the prescription does not record one: `frequency_text` is free text
  (`"Cada 8 horas PRN"`, `"30 min antes del desayuno"` — that last one has no
  administration count at all), and `dose` is a count of dosage forms (`"1"`)
  with `dose_unit` holding `"tableta"` or `"inhalación"`, not a mass. Strength in
  milligrams *is* available, in `concentration`, straight from the catalog. What
  is missing is exactly one structured field — administrations per day — and it
  is a data-entry decision, not a coding one.
- **The medication catalog is Colombian.** `CatalogoCUMs` is 165,873 CUM entries
  synced from `fevrips.sispro.gov.co`, with INVIMA registrations. The allergy
  check works on it because ATC is international, but the drug master data
  itself still has to be replaced with the Peruvian one.

## 8. Optional — object storage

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
| New oRPC route returns `404` while others return `401` | Hot reload did not register the new module | Restart the API (`bun run dev:server`) |
| Allergen picker missing groups after a catalog change | Per-process cache not invalidated | Re-run `ripsReference.syncTable`, or restart the API |
| Prescription form refuses to save without saying why | A `SearchSelect` has typed text but no option selected | Pick an option from the dropdown; the field value is the code, not the text |
| Old prescriptions all show `clear` | `db:push` added the columns without the migration backfill | Run the `UPDATE`s in §3 |
| An interaction you expected is not flagged | Its ATC group is outside `COVERED_GROUPS` | The order says `unverifiable`, not «no interaction» — widen the catalog and its coverage together |
| Huge diff on a file you barely edited | CRLF rewrite | `perl -pi -e 's/
/
/' <file>` |

## Out of scope for this boot

- Keycloak / institutional IdP
- Production deploy
- Replacing the current Preview stack
- Porting P0/P1 Admisión Perú flows
