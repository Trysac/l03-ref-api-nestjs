#!/usr/bin/env bash
# Green-baseline smoke. Run at session start from repo root. Exit non-zero = fix baseline first.
set -u

fail=0
step() { printf '== %s\n' "$1"; }
run() {
  if "$@" >/tmp/init-step.log 2>&1; then
    echo "OK   $*"
  else
    echo "FAIL $*"
    tail -n 15 /tmp/init-step.log
    fail=1
  fi
}

[ -d .git ] || { echo "FAIL not at repo root (no .git)"; exit 2; }

step "git"
git status -sb | head -n 5
git log --oneline -n 3

step "state"
[ -f STATE.md ] && echo "STATE.md present" || echo "WARN STATE.md missing"
[ -f feature_list.json ] && echo "feature_list.json present" || echo "WARN feature_list.json missing"

step "baseline"
if [ -f justfile ] && command -v just >/dev/null 2>&1; then
  run just verify
elif [ -f scripts/test-compact.py ]; then
  PY=python3
  command -v python3 >/dev/null 2>&1 || PY=python
  run "$PY" scripts/test-compact.py --fast
else
  echo "WARN no baseline command found (justfile or scripts/test-compact.py)"
fi

if [ "$fail" -ne 0 ]; then
  echo "BASELINE RED: fix before new work"
  exit 1
fi
echo "BASELINE GREEN"
