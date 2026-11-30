"""Small CI checks. Usage: python scripts/checks.py vitest

vitest: runs Vitest with JUnit and v8 coverage (json-summary), then enforces the coverage gates of
SPEC §8: >= 85 % lines overall and >= 90 % lines for src/domain. Tests that need a real mongod are
skipped with a count when the binary is unavailable (ADR 0004). Standard library only.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from tools import env as tool_env, npx  # noqa: E402

TOTAL_MIN, DOMAIN_MIN = 85.0, 90.0


def coverage(summary: dict[str, dict[str, dict[str, float]]]) -> tuple[float, float]:
    total = summary["total"]["lines"]["pct"]
    covered = count = 0
    for name, data in summary.items():
        if "/src/domain/" in name.replace("\\", "/"):
            covered += int(data["lines"]["covered"])
            count += int(data["lines"]["total"])
    return float(total), (100.0 * covered / count if count else 100.0)


def gate(total: float, domain: float) -> bool:
    return total >= TOTAL_MIN and domain >= DOMAIN_MIN


def vitest() -> int:
    summary_path = ROOT / "reports" / "coverage" / "coverage-summary.json"
    summary_path.unlink(missing_ok=True)
    code = subprocess.run(npx("vitest", "run", "--coverage"), cwd=ROOT, env=tool_env(), check=False).returncode
    if code != 0:
        return code
    total, domain = coverage(json.loads(summary_path.read_text(encoding="utf-8")))
    print(f"coverage: lines {total:.1f} % (min {TOTAL_MIN}), src/domain {domain:.1f} % (min {DOMAIN_MIN})")
    return 0 if gate(total, domain) else 1


if __name__ == "__main__":
    if sys.argv[1:] != ["vitest"]:
        print(__doc__, file=sys.stderr)
        sys.exit(2)
    sys.exit(vitest())
