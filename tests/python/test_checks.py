"""Coverage gate of scripts/checks.py (SPEC §8)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import checks  # noqa: E402


def _lines(covered: int, total: int) -> dict[str, dict[str, float]]:
    return {"lines": {"covered": covered, "total": total, "pct": 100.0 * covered / total}}


class CoverageGate(unittest.TestCase):
    def test_domain_share_is_computed_from_domain_files_only(self) -> None:
        summary = {
            "total": _lines(90, 100),
            "C:/repo/src/domain/rules.ts": _lines(45, 50),
            "C:\repo\src\domain\ical.ts": _lines(45, 50),
            "C:/repo/src/http/app.ts": _lines(0, 10),
        }
        total, domain = checks.coverage(summary)
        self.assertEqual(total, 90.0)
        self.assertEqual(domain, 90.0)

    def test_gate_needs_both_thresholds(self) -> None:
        self.assertTrue(checks.gate(85.0, 90.0))
        self.assertFalse(checks.gate(84.9, 99.0))
        self.assertFalse(checks.gate(99.0, 89.9))


if __name__ == "__main__":
    unittest.main()
