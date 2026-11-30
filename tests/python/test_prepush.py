"""Branch routing of scripts/prepush.py."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import prepush  # noqa: E402


class TouchesMain(unittest.TestCase):
    def test_feature_branch_push_does_not_touch_main(self) -> None:
        self.assertFalse(prepush.touches_main(["refs/heads/feat/x abc refs/heads/feat/x 000"]))

    def test_main_push_and_unknown_input_run_the_full_gate(self) -> None:
        self.assertTrue(prepush.touches_main(["refs/heads/main abc refs/heads/main def"]))
        self.assertTrue(prepush.touches_main([]))


if __name__ == "__main__":
    unittest.main()
