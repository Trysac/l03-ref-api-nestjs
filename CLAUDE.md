@AGENTS.md

## Compact Instructions
Keep: goal + phase; SPEC path + `feature_list.json` item id; failing tests `file:line` + reason (`.claude/tmp/last-test.log`); `STATE.md` path (checkpoint first); `.claude/.tdd-green` state, model/effort.
Drop: raw logs, tool output, dead ends.

## Verify
`python scripts/audit-budgets.py` · `python -m unittest discover tests` · project `just verify`, focused `python scripts/test-compact.py --fast`
