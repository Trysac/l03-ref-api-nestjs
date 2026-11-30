@AGENTS.md

## Compact Instructions
Keep: goal + phase; SPEC path + `feature_list.json` item id; failing tests `file:line` + reason (`.claude/tmp/last-test.log`); `STATE.md` path (checkpoint first); `.claude/.tdd-green` state, model/effort.
Drop: raw logs, tool output, dead ends.

## Verify
`python scripts/audit-budgets.py` · `python -m unittest discover tests` · project `just verify`, focused `python scripts/test-compact.py --fast`

## Tracking
Tracking: follow seguimiento-v2 (Trysac/00c-mirador/standard/seguimiento-v2.md).
Keep mirador.yaml, STATE.md and odd/tasks/*.md in that exact shape; update them in the same
commit that changes the state. Anything that needs Miguel is `needs-miguel`, never a note
inside `done`. No secrets or client data in these files.
