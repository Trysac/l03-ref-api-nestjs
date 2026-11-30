"""pre-push gate (protocol §3.4): run the ci target unless it already validated this code.

`make ci` logs its result to the git-ignored devlog/ci.pending.jsonl; the pre-commit hook moves it into
devlog/ci.jsonl with the next commit (SPEC §10), so a push leaves the tree clean. The gate is skipped
only when the last `ci` run (committed, then pending) is a success for an ancestor commit and every
change since then is under devlog/. Pushes that do not touch `main` (short `feat/*` branches, whose RED
commits fail by design, profile TDD lock) run the fast static gate only: Biome and tsc.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import devlog_ci  # noqa: E402


def _git(*args: str, root: Path = ROOT) -> str:
    git = shutil.which("git") or "git"
    out = subprocess.run([git, *args], cwd=root, capture_output=True, text=True, check=False)
    return out.stdout.strip() if out.returncode == 0 else ""


def already_validated(root: Path = ROOT) -> bool:
    runs = [r for r in devlog_ci.runs(root) if r.get("target") == "ci"]
    if not runs or runs[-1].get("conclusion") != "success":
        return False
    sha = runs[-1]["sha"]
    if _git("status", "--porcelain", root=root):
        return False
    git = shutil.which("git") or "git"
    ancestor = (
        subprocess.run(
            [git, "merge-base", "--is-ancestor", sha, "HEAD"],
            cwd=root,
            capture_output=True,
            check=False,
        ).returncode
        == 0
    )
    if not ancestor:
        return False
    changed = [p for p in _git("diff", "--name-only", sha, "HEAD", root=root).splitlines() if p]
    return all(p.startswith("devlog/") for p in changed)


def touches_main(stdin_lines: list[str]) -> bool:
    """git feeds `<local ref> <local sha> <remote ref> <remote sha>` lines to pre-push."""
    refs = [line.split()[2] for line in stdin_lines if len(line.split()) == 4]
    return not refs or "refs/heads/main" in refs


def main() -> int:
    if not touches_main(sys.stdin.read().splitlines()):
        print("pre-push: feature branch; running the static gate (biome, tsc) only")
        npm = shutil.which("npm") or "npm"
        for argv in ([npm, "exec", "--no", "--", "biome", "ci", "."], [npm, "exec", "--no", "--", "tsc", "--noEmit"]):
            code = subprocess.run(argv, cwd=ROOT, check=False).returncode
            if code != 0:
                return code
        return 0
    if already_validated():
        print("pre-push: last make ci is green and only devlog/ changed since; skipping rerun")
        return 0
    return subprocess.run([sys.executable, str(ROOT / "scripts" / "run_ci.py"), "ci"], cwd=ROOT,
                          check=False).returncode


if __name__ == "__main__":
    sys.exit(main())
