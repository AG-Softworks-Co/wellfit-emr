# P0 / P1 constraints — admission Preview flows

```
LEGAL_VALIDITY=REVIEW_REQUIRED
P0_CONSTRAINTS_VERSIONED=YES
P1_CONSTRAINTS_VERSIONED=YES
```

These constraints overlay **admission scheduling** product work. They do not change application code by themselves.  
`IMPLEMENTATION_STATUS` in this monorepo context refers to the **platform candidate** readiness to *honour* the constraint — set to `UNKNOWN` until a dedicated alignment pass; do not invent PASS.

## P0

| Step | REQUIREMENT_ID | LEVEL | IMPLICATION | IMPLEMENTATION_STATUS | LEGAL_VALIDITY |
|------|----------------|-------|-------------|----------------------|----------------|
| Exact DNI / document search | PER-ID-001 | MUST | Search by document type + number; no silent identity merge | **IMPLEMENTED (names)** · codes pending GAP-ID-001 | REVIEW_REQUIRED |
| Patient chart (ficha) | PER-PRIV-001 | MUST | Administrative projection only; no unnecessary clinical content | UNKNOWN | REVIEW_REQUIRED |
| Assignment | PER-AUTH-001, PER-APT-001 | MUST | Authorized admission role; appointment linked to identified patient | UNKNOWN | REVIEW_REQUIRED |
| Confirmation | PER-AUD-001 | MUST | Append-only trail: actor, action, timestamp, patient/appointment | UNKNOWN | REVIEW_REQUIRED |
| Receipt / comprobante | PER-PRIV-001 | MUST (privacy) | Minimize PHI on printed/shared receipt; template obligations TBD | UNKNOWN | REVIEW_REQUIRED |

## P1

| Theme | REQUIREMENT_ID | LEVEL | IMPLICATION | IMPLEMENTATION_STATUS | LEGAL_VALIDITY |
|-------|----------------|-------|-------------|----------------------|----------------|
| Selection | PER-ID-001 | MUST | Same identity rules as P0 | **IMPLEMENTED (names)** · codes pending GAP-ID-001 | REVIEW_REQUIRED |
| Availability | PER-AUD-001 | SHOULD (config changes) | Persist availability/slot changes with traceability when material | UNKNOWN | REVIEW_REQUIRED |
| Cancel / reschedule | PER-AUD-001, PER-AUTH-001 | MUST | AuthZ + audit before/after or state events | UNKNOWN | REVIEW_REQUIRED |
| Persistence / SoT | PER-APT-001 | MUST | Appointment always references identified patient | UNKNOWN | REVIEW_REQUIRED |
| Errors / contingency | PER-PRIV-001 | MUST | Error/UI paths must not leak clinical PHI to admin roles | UNKNOWN | REVIEW_REQUIRED |

## Alignment pass — PER-ID-001

Performed against the codebase, not asserted. `IMPLEMENTATION_STATUS` above is
no longer `UNKNOWN` for PER-ID-001; every other row stays `UNKNOWN` until its
own pass.

| Aspect | State |
|--------|-------|
| Canonical catalog | `config/master-data/document-types.v0.yaml` (SSOT, Zod-validated on load) |
| Document types | DNI, CE, Pasaporte, CPP, CNV, Sin documento |
| Server enforcement | `patients.create` / `patients.update` reject unknown types and malformed numbers |
| Replaces | SISPRO Colombia `TipoIdPISIS` as the identity source |
| No silent merge | `patients.checkDuplicates` reports exact and probable matches; no automatic merge |
| **Not** implemented | MINSA official codes — see **GAP-ID-001**; `minsa_code` is null everywhere by design |

**What this status does not claim.** The document *names* are implemented and
enforced. The binding to MINSA's official code table is not, and is not invented:
until GAP-ID-001 closes, this platform can register a Peruvian patient correctly
but cannot claim code-level conformance for reporting.

## Explicitly out of Preview admission blockers (v0)

| Topic | Requirement | Note |
|-------|-------------|------|
| Full RENHICE accreditation | PER-HC-002 | REFERENCE |
| SIHCE RM 164 as cutover MUST | PER-SIHCE-001 | REFERENCE · EXT-04 |
| Clinical digital signature | PER-SIG-001 | SHOULD · EXT-01 |
| Universal digital consent | PER-CON-001 | UNCERTAIN · EXT-03 |
