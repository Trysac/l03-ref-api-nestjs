"""Locate the toolchains (protocol §5: nothing global, no committed user paths).

Node and npm come from PATH (ADR 0004), gitleaks and uv from PATH, $AFORO_<NAME> or the per-user
folders. Standard library only.
"""

from __future__ import annotations

import os
import shutil
from pathlib import Path

EXE = ".exe" if os.name == "nt" else ""
HOME = Path.home()
WINGET = Path(os.environ.get("LOCALAPPDATA", HOME / "AppData" / "Local")) / "Microsoft" / "WinGet" / "Packages"


def find(name: str) -> str | None:
    override = os.environ.get(f"AFORO_{name.upper().replace('-', '_')}")
    if override:
        return override
    found = shutil.which(name)
    if found:
        return found
    for base in (HOME / ".toolchains", WINGET):
        hits = sorted(base.glob(f"*{name}*/{name}{EXE}")) if base.exists() else []
        if hits:
            return str(hits[-1])
    return None


def node() -> list[str]:
    exe = find("node")
    if exe is None:
        raise SystemExit("node not found (Node >= 24, ADR 0004)")
    return [exe]


def npm() -> list[str]:
    exe = find("npm.cmd" if os.name == "nt" else "npm") or find("npm")
    if exe is None:
        raise SystemExit("npm not found (ADR 0004)")
    return [exe]


def npx(*args: str) -> list[str]:
    """A locally installed node_modules/.bin tool, run through node (no shell shims)."""
    return [*npm(), "exec", "--no", "--", *args]


def env() -> dict[str, str]:
    out = dict(os.environ)
    out.setdefault("UV_PYTHON_INSTALL_DIR", str(HOME / ".toolchains" / "python"))
    return out
