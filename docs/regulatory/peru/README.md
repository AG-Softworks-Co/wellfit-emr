# Peru regulatory corpus (v0)

**LEGAL_VALIDITY_STATUS=`REVIEW_REQUIRED`**

> **Warning for humans and agents:** this corpus is an **operational product-constraint set** for IBT HIS Platform development. It does **not** certify that any cited statute is currently in force before a separate official-source validity review. Do **not** treat `MUST` items as court-ready legal conclusions while `validity_status=VALIDITY_REVIEW_REQUIRED`.

## Purpose

Give implementers and coding agents a local, structured view of:

- product requirements derived from Peruvian health / data / signature norms;
- capability mapping;
- admission Preview P0/P1 constraints;
- known legal gaps;
- source identifiers (`SRC-LEG-*`) without shipping statute PDFs into this repository.

## What this folder contains

| File | Role |
|------|------|
| [INDEX.md](./INDEX.md) | Navigation + levels glossary |
| [requirements.v0.yaml](./requirements.v0.yaml) | Machine-readable requirements |
| [capability-mapping.yaml](./capability-mapping.yaml) | Capability → requirements |
| [p0-p1-constraints.md](./p0-p1-constraints.md) | Admission Preview constraints |
| [legal-gaps.md](./legal-gaps.md) | Open questions for Legal |
| [sources-registry.md](./sources-registry.md) | Source index (citations only) |
| [agent-usage-contract.md](./agent-usage-contract.md) | How agents must use this corpus |

## What this folder does **not** contain

- Full statute PDF binaries;
- Legal opinions or attorney work product;
- Automatic enforcement wired into CI/runtime (v0 is consultative);
- Claims such as “MINSA compliant”, “RENHICE ready”, or “JCI compliant”.

## Architecture (hybrid)

| Layer | Role |
|-------|------|
| Program legal archive | Authoritative PDFs + `SRC-LEG-*` registry |
| Engineering corpus (**this folder**) | Structured subset for planning / implementation / review |
| Product code | Implements constraints; never invents missing articles |

## Requirement levels

| Level | Meaning for engineering |
|-------|-------------------------|
| **MUST** | Treat as blocking design constraint for the named capability unless an explicit Legal/Steering waiver is recorded |
| **SHOULD** | Strong default; document deviation |
| **REFERENCE** | Context / program track; not a Preview admission blocker by default |
| **UNCERTAIN** | Do not invent; open or escalate a legal gap |

## Validity

All sources in v0 are tagged **`VALIDITY_REVIEW_REQUIRED`**.  
Until a dedicated validity review marks a source `CONFIRMED`, agents must:

1. surface a validity warning in plans/reviews;
2. avoid stating “norma vigente confirmada”;
3. escalate when a MUST depends on an unrevalidated source and Legal has not waived.

## Related product docs

Other clinical/ops docs under `docs/` remain functional. This tree is the **compliance contract** overlay.
