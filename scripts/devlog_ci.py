"""CI run log (SPEC §10): runs append to a git-ignored pending file; the pre-commit hook consolidates it.

Usage: python scripts/devlog_ci.py consolidate [--stage]

`scripts/run_ci.py` never writes the tracked `devlog/ci.jsonl`, so the pre-push run leaves the tree clean.
`consolidate` moves the pending lines (order kept) into `devlog/ci.jsonl`; `--stage` also `git add`s it,
which puts them into the commit being made. Standard library only.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOG = Path("devlog") / "ci.jsonl"
PENDING = Path("devlog") / "ci.pending.jsonl"


def _read(path: Path) -> list[str]:
    if not path.exists():
        return []
    return [ln for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]


def append(line: dict, root: Path = ROOT) -> None:
    path = root / PENDING
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8", newline="\n") as fh:
        fh.write(json.dumps(line, ensure_ascii=False) + "\n")


def runs(root: Path = ROOT) -> list[dict]:
    """Every logged run, committed first, then pending."""
    return [json.loads(ln) for ln in [*_read(root / LOG), *_read(root / PENDING)]]


def consolidate(root: Path = ROOT) -> int:
    pending = _read(root / PENDING)
    if not pending:
        return 0
    with (root / LOG).open("a", encoding="utf-8", newline="\n") as fh:
        fh.write("".join(ln + "\n" for ln in pending))
    (root / PENDING).write_text("", encoding="utf-8")
    return len(pending)


def main(argv: list[str], root: Path = ROOT) -> int:
    if not argv or argv[0] != "consolidate" or argv[1:] not in ([], ["--stage"]):
        print(__doc__, file=sys.stderr)
        return 2
    moved = consolidate(root)
    if moved and argv[1:] == ["--stage"]:
        git = shutil.which("git") or "git"
        code = subprocess.run([git, "add", "--", LOG.as_posix()], cwd=root, check=False).returncode
        if code != 0:
            return code
    if moved:
        print(f"devlog: {moved} ci run(s) consolidated into {LOG.as_posix()}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
