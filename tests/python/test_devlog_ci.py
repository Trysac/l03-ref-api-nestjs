"""v1.0.1 (SPEC §10): CI runs log to a git-ignored pending file, consolidated by the pre-commit hook."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
import unittest.mock
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import devlog_ci  # noqa: E402
import prepush  # noqa: E402
import run_ci  # noqa: E402

GIT = shutil.which("git") or "git"


def _line(sha: str, conclusion: str = "success", target: str = "ci") -> dict:
    return {"schema": "devlog.v1", "type": "ci", "sha": sha, "target": target, "conclusion": conclusion}


def _git(root: Path, *args: str) -> str:
    out = subprocess.run([GIT, *args], cwd=root, capture_output=True, text=True, check=True)
    return out.stdout.strip()


class TmpRepo(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)
        (self.root / "devlog").mkdir()

    def lines(self, name: str) -> list[dict]:
        path = self.root / "devlog" / name
        if not path.exists():
            return []
        return [json.loads(x) for x in path.read_text(encoding="utf-8").splitlines() if x.strip()]

    def init_git(self) -> None:
        _git(self.root, "init", "-q", "-b", "main")
        _git(self.root, "config", "user.email", "t@example.invalid")
        _git(self.root, "config", "user.name", "t")
        _git(self.root, "config", "core.hooksPath", "no-hooks")
        shutil.copy(ROOT / ".gitignore", self.root / ".gitignore")
        (self.root / "devlog" / "ci.jsonl").write_text("", encoding="utf-8")
        (self.root / "app.txt").write_text("v1\n", encoding="utf-8")
        _git(self.root, "add", "-A")
        _git(self.root, "commit", "-q", "-m", "init")


class AppendAndConsolidate(TmpRepo):
    def test_append_writes_pending_only(self) -> None:
        devlog_ci.append(_line("aaa"), root=self.root)
        self.assertEqual(self.lines("ci.pending.jsonl"), [_line("aaa")])
        self.assertFalse((self.root / "devlog" / "ci.jsonl").exists())

    def test_consolidate_moves_lines_in_order_and_empties_pending(self) -> None:
        (self.root / "devlog" / "ci.jsonl").write_text(json.dumps(_line("old")) + "\n", encoding="utf-8")
        devlog_ci.append(_line("a1"), root=self.root)
        devlog_ci.append(_line("a2"), root=self.root)
        self.assertEqual(devlog_ci.consolidate(root=self.root), 2)
        self.assertEqual([r["sha"] for r in self.lines("ci.jsonl")], ["old", "a1", "a2"])
        self.assertEqual(self.lines("ci.pending.jsonl"), [])
        self.assertEqual(devlog_ci.consolidate(root=self.root), 0)

    def test_runs_reads_log_then_pending(self) -> None:
        (self.root / "devlog" / "ci.jsonl").write_text(json.dumps(_line("old")) + "\n", encoding="utf-8")
        devlog_ci.append(_line("new"), root=self.root)
        self.assertEqual([r["sha"] for r in devlog_ci.runs(root=self.root)], ["old", "new"])

    def test_run_ci_logs_to_pending(self) -> None:
        noop = [("noop", [sys.executable, "-c", "pass"])]
        with unittest.mock.patch.object(run_ci, "ROOT", self.root), \
                unittest.mock.patch.dict(run_ci.TARGETS, {"build": noop}):
            self.assertEqual(run_ci.run("build", log=True), 0)
        self.assertEqual(len(self.lines("ci.pending.jsonl")), 1)
        self.assertEqual(self.lines("ci.jsonl"), [])


class GitFlow(TmpRepo):
    def test_pending_file_is_ignored_so_the_tree_stays_clean(self) -> None:
        self.init_git()
        devlog_ci.append(_line("x"), root=self.root)
        self.assertEqual(_git(self.root, "status", "--porcelain"), "")

    def test_consolidate_stage_adds_lines_to_the_next_commit(self) -> None:
        self.init_git()
        devlog_ci.append(_line("x"), root=self.root)
        self.assertEqual(devlog_ci.main(["consolidate", "--stage"], root=self.root), 0)
        self.assertEqual(_git(self.root, "diff", "--cached", "--name-only"), "devlog/ci.jsonl")

    def test_prepush_skips_on_green_pending_run_for_head(self) -> None:
        self.init_git()
        devlog_ci.append(_line(_git(self.root, "rev-parse", "--short", "HEAD")), root=self.root)
        self.assertTrue(prepush.already_validated(root=self.root))

    def test_prepush_reruns_when_code_changed_since_the_run(self) -> None:
        self.init_git()
        devlog_ci.append(_line(_git(self.root, "rev-parse", "--short", "HEAD")), root=self.root)
        (self.root / "app.txt").write_text("v2\n", encoding="utf-8")
        _git(self.root, "commit", "-q", "-am", "change")
        self.assertFalse(prepush.already_validated(root=self.root))

    def test_prepush_reruns_after_a_red_run(self) -> None:
        self.init_git()
        devlog_ci.append(_line(_git(self.root, "rev-parse", "--short", "HEAD"), "failure"), root=self.root)
        self.assertFalse(prepush.already_validated(root=self.root))


class RepoWiring(unittest.TestCase):
    def test_repo_ignores_pending_and_hook_consolidates(self) -> None:
        self.assertEqual(_git(ROOT, "check-ignore", "devlog/ci.pending.jsonl"), "devlog/ci.pending.jsonl")
        hook = (ROOT / ".githooks" / "pre-commit").read_text(encoding="utf-8")
        self.assertIn("scripts/devlog_ci.py consolidate --stage", hook)

    def test_make_ci_runs_these_tests(self) -> None:
        self.assertIn("scripts-unittest", [name for name, _ in run_ci.TARGETS["ci"]])


if __name__ == "__main__":
    unittest.main()
