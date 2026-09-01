# Role / profile / professional-type canon (v0)

```
PRINCIPLE=AUTH_ROLE != UX_PROFILE != PROFESSIONAL_TYPE
SOURCE_OF_TRUTH=config/master-data/{auth-roles,ux-profiles,professional-types,demo-users,role-capabilities,role-gaps}.v0.yaml
RUNTIME_LOADER=packages/api/src/master-data/role-profile.ts
RUNTIME_RBAC=packages/api/src/security/permissions.ts (unchanged in v0)
```

## Layers

| Layer | Purpose | Example |
|-------|---------|---------|
| **Auth role** | Authorization — what the user may do | `EXECUTIVO_CITAS` → platform `reception` (provisional) |
| **UX profile** | Experience — landing, nav scope, widgets | `ADMISSION` for Ejecutivo de citas |
| **Professional type** | Clinical identity — registry, templates | `physician`, `nurse`, `psychologist` |

## Ejecutivo de Citas (P0/P1)

| Field | Canon |
|-------|--------|
| Auth role | `EXECUTIVO_CITAS` |
| Platform code (provisional) | `reception` |
| IBT web role | `adm_006` |
| UX profile | `ADMISSION` |
| Default landing (target) | `/appointments` (monorepo) · `/ventanilla/...` (ibt-his-web) |
| Regulatory constraints | PER-PRIV-001 · PER-AUTH-001 · PER-AUD-001 · PER-APT-001 |

Capabilities: `patient.search`, `appointment.create/cancel/reschedule/confirm`, `availability.read`, `appointment.receipt` — **deny** `clinical_record`, `encounter`.

## Clinical profile convergence

Médico / Enfermera / Psicóloga share **UX profile `CLINICAL`** (ibt-his-web UNIFIED_PROFESSIONAL_WORKSPACE) but retain distinct auth boundaries where implemented (`physician`, `nurse`; psychologist pending — ROLE-GAP-003).

## Legacy mapping (monorepo login / seed)

| Legacy label | Auth role | UX profile | Action |
|--------------|-----------|------------|--------|
| Administrador | SYSTEM_ADMIN (+ multi-grant seed) | ADMIN | MAP |
| Médico | PHYSICIAN | CLINICAL | MAP |
| Enfermera | NURSE | CLINICAL | MAP |
| Admisión | EXECUTIVO_CITAS | ADMISSION | MAP |
| Maestro de Agenda | SCHEDULING_ADMIN | SCHEDULING | MAP |
| Facturación | BILLING | BILLING | KEEP |
| Auditor | AUDITOR | SECURITY | KEEP |
| Seguridad | SECURITY_ADMIN | SECURITY | KEEP |
| Soporte | SUPPORT | SUPPORT | KEEP |
| Portal Paciente | PATIENT_PORTAL | PATIENT | KEEP |

## Non-goals (v0)

- No AuthZ rewrite · no Keycloak · no navigation redesign
- No production role migration
- No regulatory corpus edits

See `config/master-data/role-gaps.v0.yaml` for open questions.
