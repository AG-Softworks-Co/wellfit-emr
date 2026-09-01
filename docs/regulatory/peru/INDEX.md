# Index — Peru regulatory corpus v0

```
LEGAL_VALIDITY_STATUS=REVIEW_REQUIRED
CORPUS_VERSION=v0
REQUIREMENTS_FILE=requirements.v0.yaml
```

## Quick links

1. [README / contract](./README.md)
2. [Requirements YAML](./requirements.v0.yaml)
3. [Capability mapping](./capability-mapping.yaml)
4. [P0 / P1 constraints](./p0-p1-constraints.md)
5. [Legal gaps](./legal-gaps.md)
6. [Sources registry](./sources-registry.md)
7. [Agent usage contract](./agent-usage-contract.md)

## MUST requirements (admission / identity / privacy / audit)

| ID | Theme |
|----|--------|
| `PER-ID-001` | Patient identity (DS 024-2005-SA) |
| `PER-PRIV-001` | Admin vs clinical privacy boundary (Ley 29733) |
| `PER-AUTH-001` | Authorized role for admission writes |
| `PER-APT-001` | Appointment ↔ identified patient |
| `PER-AUD-001` | Audit trail for appointment lifecycle |

## Counts (v0)

| Level | Count |
|-------|------:|
| MUST | 5 |
| SHOULD | 3 |
| REFERENCE | 2 |
| UNCERTAIN | 2 |
| **Total** | **12** |
| Sources indexed | 20 (all `VALIDITY_REVIEW_REQUIRED`) |
