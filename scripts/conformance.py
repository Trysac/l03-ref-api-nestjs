"""Run the Aforo conformance suite (r1-aforo-spec) against this implementation.

Starts the built API (`node dist/main.js`, local-lite in-memory store with its in-process outbox
dispatcher, ADR 0005) twice on loopback: in test mode on 20380 (target) and without test mode on 20381
(`--non-test-target`, mandatory for the security verdict). Waits for /readyz, runs `aforo-conformance
run` from the pinned checkout `.aforo-spec`, and stops both. JUnit reports land in reports/conformance/,
full-run summaries in evidence/<date>/. Adapted from L07.

Usage: python scripts/conformance.py [--fast] [--only acceptance,race]
"""

from __future__ import annotations

import argparse
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from contextlib import ExitStack, contextmanager
from collections.abc import Iterator
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from tools import env as tool_env, node  # noqa: E402

SPEC = Path(os.environ.get("AFORO_SPEC_DIR", ROOT / ".aforo-spec"))  # make spec (tag v2.0.0)
TARGET_PORT, NON_TEST_PORT = 20380, 20381
LABEL, REPO = "L03", "l03-ref-api-nestjs"
EXE = ".exe" if os.name == "nt" else ""


def _sha() -> str:
    out = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True, text=True,
                         check=False)
    # Anything that changes the running app counts (review A1: the L02 copy looked at src/ only).
    dirty = subprocess.run(["git", "status", "--porcelain", "--", "src", "package.json", "package-lock.json", "tsconfig.json", "tsconfig.build.json"], cwd=ROOT,
                           capture_output=True, text=True, check=False).stdout.strip()
    sha = out.stdout.strip()
    if not sha:
        raise SystemExit("no git commit to attribute the evidence to")
    return sha + ("-dirty" if dirty else "")


KEYGEN = ("const {generateKeyPairSync}=require('node:crypto');"
          "process.stdout.write(generateKeyPairSync('ec',{namedCurve:'P-256'}).privateKey"
          ".export({type:'pkcs8',format:'pem'}))")


def server() -> list[str]:
    """The API process: Nest on Fastify with the in-process outbox dispatcher (ADR 0003, 0005)."""
    return [*node(), "--enable-source-maps", "dist/main.js"]


def find_uv() -> str | None:
    """uv from PATH, $AFORO_UV, or the per-user toolchains folder (never a committed path)."""
    found = shutil.which("uv") or os.environ.get("AFORO_UV")
    if found:
        return found
    candidates = sorted((Path.home() / ".toolchains").glob(f"uv-*/uv{EXE}"))
    return str(candidates[-1]) if candidates else None


def _busy(port: int) -> bool:
    with socket.socket() as sock:
        sock.settimeout(1)
        return sock.connect_ex(("127.0.0.1", port)) == 0


def _ready(url: str, timeout: float = 90.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{url}/readyz", timeout=2) as resp:  # noqa: S310
                if resp.status == 200:
                    return
        except OSError:
            pass
        time.sleep(0.5)
    raise RuntimeError(f"{url} not ready after {timeout:.0f}s")


@contextmanager
def app(port: int, test_mode: bool) -> Iterator[str]:
    if _busy(port):
        raise SystemExit(f"port {port} busy: stop the other server first")
    env = {**tool_env(), "AFORO_TEST_MODE": "true" if test_mode else "false",
           "AFORO_PORT": str(port), "AFORO_ADDR": "127.0.0.1"}
    env["NODE_ENV"] = "production"
    if test_mode:
        env["AFORO_CLOCK_FIXED"] = "2027-03-01T12:00:00Z"
    else:  # throwaway key material for the non-test probe (config refuses to start without it)
        env.setdefault("AFORO_WEBHOOK_SECRET_KEY", secrets.token_hex(32))
        if "AFORO_JWT_PRIVATE_KEY_FILE" not in env:
            key = ROOT / "reports" / f"probe-jwt-{port}.pem"
            key.parent.mkdir(parents=True, exist_ok=True)
            key.write_bytes(subprocess.run([*node(), "-e", KEYGEN], cwd=ROOT, check=True,
                                           capture_output=True).stdout)
            env["AFORO_JWT_PRIVATE_KEY_FILE"] = str(key)
    log_path = ROOT / "reports" / f"app-{port}.log"
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("w", encoding="utf-8") as log:
        procs = [subprocess.Popen(server(), cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT)]
        url = f"http://127.0.0.1:{port}"
        try:
            _ready(url)
            if any(p.poll() is not None for p in procs):
                raise RuntimeError(f"app on {port} exited; see {log_path}")
            yield url
        finally:
            for proc in procs:
                proc.terminate()
            for proc in procs:
                try:
                    proc.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    proc.kill()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fast", action="store_true")
    parser.add_argument("--only")
    args = parser.parse_args()
    uv = find_uv()
    if uv is None or not (SPEC / "pyproject.toml").exists():
        print(f"needs uv and a checkout of r1-aforo-spec at {SPEC}", file=sys.stderr)
        return 2
    with ExitStack() as stack:
        target = stack.enter_context(app(TARGET_PORT, test_mode=True))
        non_test = stack.enter_context(app(NON_TEST_PORT, test_mode=False))
        cmd = [uv, "run", "--frozen", "--project", str(SPEC), "aforo-conformance", "run",
               "--target", target, "--non-test-target", non_test, "--label", LABEL]
        if args.fast:
            cmd.append("--fast")
        if args.only:
            cmd += ["--only", args.only]
        env = {**os.environ}
        env.setdefault("UV_PYTHON_INSTALL_DIR", str(Path.home() / ".toolchains" / "python"))
        code = subprocess.run(cmd, cwd=SPEC, env=env, check=False).returncode
    reports = ROOT / "reports" / "conformance"
    reports.mkdir(parents=True, exist_ok=True)
    for junit in (SPEC / "reports").glob("junit-*.xml"):
        shutil.copy2(junit, reports / junit.name)
    # Full runs write their summary into the clone's evidence/<date>/: move it here so the
    # pinned checkout stays clean and the evidence lives with this implementation.
    for summary in (SPEC / "evidence").glob(f"20*/*-{LABEL}*"):
        dest = ROOT / "evidence" / summary.parent.name
        dest.mkdir(parents=True, exist_ok=True)
        text = summary.read_text(encoding="utf-8")
        try:  # tie the evidence to the commit it measured (review A23)
            data = json.loads(text)
            data["implementation"] = {"repo": REPO, "commit": _sha()}
            text = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
        except json.JSONDecodeError:
            pass
        for prefix in (str(SPEC), str(SPEC).replace("\\", "\\\\"), SPEC.as_posix()):
            text = text.replace(prefix, ".aforo-spec")  # no local user paths in evidence
        (dest / summary.name).write_text(text, encoding="utf-8", newline="\n")
        summary.unlink()
    return code


if __name__ == "__main__":
    sys.exit(main())
