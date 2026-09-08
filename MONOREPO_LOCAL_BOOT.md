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
bun run seed -- --clean          # ver la nota de abajo
cd packages/api && bun run invariants && bun run e2e && bun run e2e:ui
```

**The clean seed belongs in the gate, not before it.** Types, tests, E2E and the
domain invariants once ran all green while `bun run seed --clean` was failing:
every one of them ran against an *already seeded* database, so none exercised
the path that creates the data. Underneath was a state the seed had been
producing all along — two patients booked with the same practitioner at the same
minute. Green on existing data says the system does not break on rows that are
already there. It says nothing about the code that writes them.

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

Twenty-one walkthroughs, **280 checks** as of this guide. **Every declared invariant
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
| `agenda-day-board` | The day grid turned: hours down, practitioners across. Not that the endpoint answers, but that the grid **tells the truth** — a booking changes the cell it should and no other, filters actually narrow, and the agenda master sees the site's capacity **without a single patient name** |
| `agenda-day-console` | Working one site's day from one screen: the **arrival stamp** (the status said «in the waiting room» but not since when, so nobody could tell who had been waiting half an hour), the **reason** a slot is blocked (a lunch break an emergency may interrupt is not an institutional training), and **finding the next free slot** by specialty and duration without a fixed date — the question that comes in by phone |
| `agenda-holidays-recurring` | The blocks created in bulk: **national holidays** (sixteen a year in Peru, several of them movable) and **recurring blocks** («clinical meeting every Friday»). Defends that the slot really leaves the counter, that applying twice duplicates nothing, and that the whole series can be undone at once |
| `care-handoff` | Handing over responsibility between services. The transfer moves the bed; the handoff moves **the responsibility and what the receiving team needs to know**. Four things make it worth having: it does **not block the transfer** (a critical patient does not wait for someone to finish typing), it **moves and closes nothing** (it is information about a change that already happened, not a second way to transfer), **someone else accepts it** (a handoff you accept yourself only records two keystrokes), and it **reaches the receiving service's inbox** — plus the staff alert that fires with it and, crucially, **switches off when the handoff is accepted, not when someone clicks «seen»** |
| `patient-portal` | That the door is **shut**. The `patient_portal` role has read permissions but there is no titular binding yet — nothing says which patient this account is — so «can read patients» would mean «can read *any* patient». The walkthrough proves it reaches nobody, and would go red the day someone loosens the scope because the portal shows nothing |
| `rips-export` | RIPS is **Colombian regulation** and this walkthrough says so out loud, asserting the CUM catalog still comes from `fevrips.sispro.gov.co` so nobody deploys thinking the Peruvian padrón is already in. What it defends is not conformance but the mechanism: no validating what was never generated, exporting needs a second factor and is not a clinical permission, and reading a code catalog is not exporting one |
| `access-boundaries` | Deny-by-default: no session, wrong role, anti-enumeration, list scope |

R—07 (immutable, auditable records) is exercised inside `clinical-journey`:
correcting a diagnosis without a reason is refused, and the corrected record
keeps its history.

**Idempotence is measured, not assumed.** These are the deltas of one full run,
counted before and after — not an estimate:

| Counter | Delta | Why it is a fact and not a leak |
|---------|-------|----------------------------------|
| appointments | **+9** | eight cancelled, one completed. `appointments` exposes no `delete`, and rightly so: a cancelled appointment is a fact, and erasing it would leave the agenda counting wrong |
| free slots | **−1** | the one appointment the console walkthrough **completes**. It has to: what it defends is that the arrival stamp survives the visit, and you do not cancel a visit that happened. A completed visit consumes its slot in real life too |
| stay periods | **+4** | the transfers genuinely happened (R—07) |
| handoffs | **+1** | a handoff is clinical history; there is no endpoint to delete one, and there should not be |
| staff alerts | **+1** | resolved, never open. An alert switches off because the fact behind it stopped being true — the walkthrough accepts the handoff, so its alert closes on its own |
| everything else | **0** | patients, encounters, orders, dispenses, returns, billing lines, diagnoses, procedures, active allergies, occupied beds and active schedule exceptions all return to their starting counts |

Audit events grow too, append-only by design; that is the point.

Two things that would have grown and do not, because the walkthroughs undo them
on purpose: the **schedule block** is released (blocking one day removes 168
slots from the seeded grid, and leaving it in place would eat a day of agenda
per run until the others found none), and **no bed is left orphaned** — none
marked occupied by an encounter that no longer exists. Resolved allergies are
the same idea: `clinicalRecords` exposes no `deleteAllergy` because a recorded
allergy is clinical history, so the recoding walkthrough resolves the ones it
creates. A resolved allergy takes no part in any check.

The one delta worth watching is the free slot. One per run out of ~6.900 is
harmless for a long time, but it is **erosion, not noise**: if this guide ever
says the agenda is exhausted, this is where it went.

Two consecutive runs give 280/280.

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

## 7b. Domain invariants — asking the database if it holds an impossible state

```bash
cd packages/api && bun run invariants
DATABASE_URL=file:/path/to/a/copy.db bun run invariants
```

Nine statements about states the model must never admit: a bed occupied by a
closed encounter, an inpatient with no location, an encounter closed without a
payer or without a principal diagnosis, a dispense dated after the encounter
ended, overlapping coverage periods, a practitioner still listed as responsible
for a finished visit.

These are **not** unit tests. A unit test says a function behaves for the inputs
I hand it; this says the database does not contain an impossible state, wherever
it came from. When one fails, do not fix the check — there is a code path that
broke the model.

They are written in SQL rather than through the ORM on purpose: an invariant has
to run against *any* database — a production copy, a dump attached to a support
report — without dragging the whole application behind it.

**Declared debt, not silent debt.** Known violations live in
`compliance_exception` with a reason and the date the rule came into force.
What is in that table prints as known; what is not prints red, and the process
exits non-zero — so it works as a gate in CI, not only as a report someone has
to read carefully.

```bash
cd packages/api && bun run sanitize
```

Repairs what is repair (a participation closed with its own encounter's end
date, the bed's status mirror against the open stay period, synthetic seed
dates), assigns a payer where the patient has a registered coverage, and
*declares* what cannot be fixed without rewriting the past. A patient with no
registered coverage is **left without a payer** — inventing one would be exactly
the mistake these rules exist to prevent.

Expected output on a freshly seeded database: nine green, two declared
(`ANTERIOR_A_REGLA`).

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
| `bun run seed --clean` fails mid-run with a libSQL session error | SQLite takes a write lock; the dev server was serving requests against the same file. Seen once, not reproducible across three consecutive runs afterwards | Stop the dev server before reseeding, then restart it |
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
