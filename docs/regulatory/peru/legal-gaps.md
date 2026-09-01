# Legal gaps

Open questions that **must not** be closed by inventing statutory text. Escalate to Legal / program leadership.

| LEGAL_GAP_ID | QUESTION | WHY_IT_MATTERS | AFFECTED_MODULES | DECISION_BLOCKED | WHO_SHOULD_VALIDATE | STATUS |
|--------------|----------|----------------|------------------|------------------|---------------------|--------|
| EXT-01 | What constitutes a valid clinical/Rx signature in HIS (Ley 27269 / INDECOPI / institutional policy)? | Avoid treating PNG/rubric as digital signature | signature, prescription, encounter | YES for deep clinical write | Legal | OPEN |
| EXT-02 | Legal retention period for clinical record and audit logs applicable to IBT? | Retention productization / storage policy | audit, clinical_record, data.export | YES for retention features | Legal | OPEN |
| EXT-03 | When is digital informed consent mandatory in CE / ED / Hosp within Exit scope? | Consent UX gates | consent, encounter | Conditional | Legal | OPEN |
| EXT-04 | Do RM 164-2025 / 188-2026 impose HIS cutover conditions or only SIHCE accreditation program? | Scope / messaging | reports, clinical_record | Steering if institutional | Legal + Steering | OPEN |
| EXT-05 | Which MINSA epidemiological reports must exist day-1 if HOSIX reporting is turned off? | Cutover data path | reports, data.export | YES if legacy SQL off | Legal + Ops | OPEN |
| EXT-06 | Admin/clinical privacy: Ley 29733 vs JCI accreditation claims? | Messaging; CCR already uses 29733 | roles, privacy | No (privacy CCR stands) | Legal | OPEN |
| EXT-07 | Authorship vs rubric on admission/discharge documentation? | Documentation UX | signature, clinical_record | Medium | Legal | OPEN |
| GAP-TEL-001 | Is there a telemedicine statute/SRC entry applicable to this HIS scope? | Missing source in registry | telemedicine | No until product scope | Legal | OPEN |
| GAP-SUS-001 | SUSALUD obligations in core HIS vs claims/complaints modules? | Module scope | reporting / claims | No for admission P0/P1 | Legal | OPEN |
| GAP-PHARM-001 | Is ambulatory pharmacy/prescription corpus sufficient for deep Rx? | Thin coverage today | pharmacy, prescription | Yes when building Rx deep | Legal + Clinical | OPEN |

```
LEGAL_GAPS_VERSIONED=YES
```
