---
paths:
  - "openspec/**"
  - "**/SPEC.md"
---
# OpenSpec deltas
- Spec of record in `openspec/specs/<capability>/spec.md`.
- Change = folder `openspec/changes/<slug>/` with `proposal.md`, `tasks.md`, `specs/<cap>/spec.md` delta.
- Delta sections: `## ADDED Requirements`, `## MODIFIED Requirements`, `## REMOVED Requirements`.
- Requirements use SHALL/MUST; each has ≥1 `#### Scenario:` with GIVEN/WHEN/THEN.
- Never edit `openspec/specs/` directly during change → write delta; archive on merge.
- SPEC.md ≤120 lines; link change folder instead of copying.
