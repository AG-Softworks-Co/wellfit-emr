# Agent usage contract — Peru regulatory corpus

```
AGENT_USAGE_CONTRACT_VERSIONED=YES
LEGAL_VALIDITY_STATUS=REVIEW_REQUIRED
```

## Before implementing a regulated capability

1. Read [INDEX.md](./INDEX.md) and [capability-mapping.yaml](./capability-mapping.yaml).
2. Load matching rows from [requirements.v0.yaml](./requirements.v0.yaml).
3. Classify applicable items as MUST / SHOULD / REFERENCE / UNCERTAIN.
4. Put MUST (and relevant SHOULD) into the implementation plan.
5. Register open items from [legal-gaps.md](./legal-gaps.md); **do not invent** statutory answers.
6. If `validity_status != CONFIRMED` (v0: all are `VALIDITY_REVIEW_REQUIRED`), emit a validity warning — do not claim official current force.
7. In code review, verify applicable MUST constraints are addressed or explicitly waived by Legal/Steering.

## Suggested planning / review fields

```text
REGULATORY_CHECK=PASS|FAIL|WARN
APPLICABLE_REQUIREMENTS=[PER-…]
MUST_REQUIREMENTS=[PER-…]
UNCERTAIN_REQUIREMENTS=[PER-…]
LEGAL_GAPS=[EXT-…|GAP-…]
BLOCKING_COMPLIANCE_GAPS=[…]
VALIDITY_WARNINGS=YES|NO
```

## Anti-patterns

- Copying PDFs into feature branches “just in case”.
- Treating REFERENCE / UNCERTAIN as silent MUST.
- Hard-coding retention periods (e.g. “7 years”) without EXT-02 closure.
- Claiming RENHICE / SIHCE / JCI / “MINSA compliance” from this corpus alone.
- Auto-wiring enforcement without an explicit platform decision (not in v0 scope).
