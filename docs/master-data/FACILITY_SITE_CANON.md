# Facility / site canon (v0)

```
SOURCE_OF_TRUTH=config/master-data/facilities.v0.yaml
RUNTIME_LOADER=packages/api/src/master-data/facilities.ts
DB_ENTITY=site (existing) — no parallel model
```

## Purpose

Single catalog for IBT facility names/codes used by seed and future product surfaces.
UI facility dropdowns continue to read persisted `site` rows; seed writes canonical names/codes into those rows.

## Canonical facilities

| facility_id | site_code | official_name | seed_default | notes |
|-------------|-----------|---------------|--------------|-------|
| HGK | HGK | Hospital Guillermo Kaelin de la Fuente | yes | from ibt-his-web `ibtEstablishments.ts` |
| PKL | PKL | Policlínico Guillermo Kaelin de la Fuente | yes | from ibt-his-web |
| HBT | HBT | Hospital Alberto Leonardo Barton Thompson | no | IPRESS `00018319`; `site_code` provisional |

## Normalization (monorepo)

| CURRENT_VALUE | CANONICAL_FACILITY | ACTION |
|---------------|--------------------|--------|
| Sede Bogotá Norte / WF-BOG-01 | HGK | REPLACE |
| Sede Bogotá Sur / WF-BOG-02 | PKL | REPLACE |
| Clínica Demo IBT HIS (org) | Complejo Guillermo Kaelin | REPLACE |
| Hospital Guillermo Kaelin | HGK | ALIAS |
| Complejo Guillermo Kaelin | HGK complex / org demo | ALIAS / KEEP |
| Hospital Barton | HBT | ALIAS |
| Hospital Alberto Leonardo Barton Thompson | HBT | KEEP |
| Kaelín (accent variant) | HGK | ALIAS intent — not listed until seen in product strings |
| WF-BOG-* | — | REPLACE (retired) |

## Ambiguities

- **HBT `site_code`**: provisional (`PROVISIONAL_REVIEW`); not present in ibt-his-web establishment mock.
- **Barton address / city**: unknown in product canon — left null.
- **Municipality codes in seed**: still resolved from local SISPRO (Colombia) tables; Peru geo binding is out of scope for this PR.

## Non-goals

- No clinical / admission flow changes
- No Preview / 09 interference
- No regulatory corpus edits
- No branding PR merge
