"""Smoke test for the Gravix provider against a live Gravix deployment.

Runs the provider lifecycle end-to-end without the OSWorld ML stack:
allocate -> start (tunnel + readiness) -> /platform -> /screenshot ->
/accessibility -> revert (fresh runtime) -> old runtime gone -> restart ->
kill.

Exits 0 on success, non-zero on any failure, and prints a timing summary.

Usage:
    GRAVIXLAYER_API_KEY=... GRAVIX_OSWORLD_TEMPLATE=osworld \
        python -m desktop_env.providers.gravix.smoke_test
    # GRAVIX_SMOKE_REQUIRE_A11Y=1  -> require /accessibility HTTP 200
    # GRAVIX_SMOKE_SKIP_REVERT=1   -> skip the revert / restart path
"""
from __future__ import annotations

import logging
import os
import sys
import time
from typing import NamedTuple, Optional

import requests

from desktop_env.providers.gravix.client import get_client
from desktop_env.providers.gravix.manager import GravixVMManager
from desktop_env.providers.gravix.provider import GravixProvider

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")

_REQUEST_TIMEOUT = (10.0, 30.0)
_OLD_RUNTIME_GONE_TIMEOUT_SEC = 180.0


class GravixSmokeError(RuntimeError):
    pass


class LocalPorts(NamedTuple):
    host: str
    server: int
    chromium: int
    vnc: int
    vlc: int


def _fmt(seconds: float) -> str:
    return f"{seconds:.1f}s"


def _pass(stage: str, message: str) -> None:
    print(f"[PASS] {stage}: {message}")


def _parse_ip_ports(ip_ports: str) -> LocalPorts:
    try:
        host, server, chromium, vnc, vlc = ip_ports.rsplit(":", 4)
        parsed = LocalPorts(host, int(server), int(chromium), int(vnc), int(vlc))
    except ValueError as exc:
        raise GravixSmokeError(
            f"expected '127.0.0.1:<server>:<chromium>:<vnc>:<vlc>', got {ip_ports!r}"
        ) from exc
    if host != "127.0.0.1":
        raise GravixSmokeError(f"expected host '127.0.0.1', got {host!r}")
    return parsed


def _assert_platform(ports: LocalPorts, stage: str) -> None:
    url = f"http://{ports.host}:{ports.server}/platform"
    r = requests.get(url, timeout=_REQUEST_TIMEOUT)
    if r.status_code != 200:
        raise GravixSmokeError(f"GET {url} -> HTTP {r.status_code}: {r.text[:200]!r}")
    if r.text.strip() != "Linux":
        raise GravixSmokeError(f"GET {url} -> {r.text.strip()!r}, expected 'Linux'")
    _pass(stage, f"{url} -> Linux")


def _assert_screenshot(ports: LocalPorts) -> None:
    url = f"http://{ports.host}:{ports.server}/screenshot"
    r = requests.get(url, timeout=_REQUEST_TIMEOUT)
    if r.status_code != 200:
        raise GravixSmokeError(f"GET {url} -> HTTP {r.status_code}")
    if not r.content.startswith(b"\x89PNG"):
        raise GravixSmokeError(f"GET {url} did not return a PNG ({len(r.content)} bytes)")
    _pass("screenshot", f"{len(r.content) // 1024} KB PNG")


def _probe_accessibility(ports: LocalPorts) -> None:
    url = f"http://{ports.host}:{ports.server}/accessibility"
    r = requests.get(url, timeout=(10.0, 120.0))
    if r.status_code == 200:
        _pass("accessibility", f"HTTP 200, {len(r.content)} bytes")
        return
    msg = f"GET {url} -> HTTP {r.status_code}"
    if os.environ.get("GRAVIX_SMOKE_REQUIRE_A11Y") == "1":
        raise GravixSmokeError(msg)
    print(f"[WARN] accessibility: {msg} (set GRAVIX_SMOKE_REQUIRE_A11Y=1 to fail on this)")


def _wait_for_old_runtime_gone(client, runtime_id: str) -> str:
    deadline = time.monotonic() + _OLD_RUNTIME_GONE_TIMEOUT_SEC
    while time.monotonic() < deadline:
        try:
            runtime = client.runtime.get(runtime_id)
        except Exception as exc:  # noqa: BLE001 - not-found is what we want
            if "404" in str(exc) or "not found" in str(exc).lower():
                return "not found"
            raise
        status = (getattr(runtime, "status", "") or "").lower()
        if status in ("killed", "terminated", "stopped", "deleted"):
            return f"status={status}"
        time.sleep(3)
    raise GravixSmokeError(
        f"old runtime {runtime_id} still present after {_OLD_RUNTIME_GONE_TIMEOUT_SEC:.0f}s"
    )


def main() -> int:
    manager = GravixVMManager()
    provider = GravixProvider()
    client = get_client()
    timings: dict = {}
    vm_id: Optional[str] = None
    exit_code = 0

    t0 = time.monotonic()
    try:
        vm_id = manager.get_vm_path(os_type="Ubuntu", region=None)
        timings["allocate"] = time.monotonic() - t0
        _pass("allocate", f"runtime {vm_id} in {_fmt(timings['allocate'])}")

        t = time.monotonic()
        provider.start_emulator(vm_id, headless=True, os_type="Ubuntu")
        timings["start+tunnel+ready"] = time.monotonic() - t
        _pass("start", f"tunnel + server ready in {_fmt(timings['start+tunnel+ready'])}")

        ip_ports = provider.get_ip_address(vm_id)
        ports = _parse_ip_ports(ip_ports)
        _pass("ip_ports", ip_ports)

        _assert_platform(ports, "platform")
        _assert_screenshot(ports)
        _probe_accessibility(ports)

        if os.environ.get("GRAVIX_SMOKE_SKIP_REVERT") != "1":
            t = time.monotonic()
            old_id = vm_id
            new_id = provider.revert_to_snapshot(old_id, "init_state")
            timings["revert"] = time.monotonic() - t
            if new_id == old_id:
                raise GravixSmokeError("revert_to_snapshot returned the same runtime id")
            vm_id = new_id
            _pass("revert", f"fresh runtime {new_id} in {_fmt(timings['revert'])}")

            gone = _wait_for_old_runtime_gone(client, old_id)
            _pass("old-runtime-teardown", f"{old_id} -> {gone}")

            provider.start_emulator(vm_id, headless=True, os_type="Ubuntu")
            ports = _parse_ip_ports(provider.get_ip_address(vm_id))
            _assert_platform(ports, "platform-after-revert")
            _assert_screenshot(ports)

    except Exception as exc:  # noqa: BLE001 - smoke test reports, doesn't raise
        print(f"[FAIL] {exc}", file=sys.stderr)
        exit_code = 1
    finally:
        if vm_id is not None:
            try:
                provider.stop_emulator(vm_id)
                _pass("teardown", f"runtime {vm_id} deleted")
            except Exception as exc:  # noqa: BLE001
                print(f"[WARN] teardown failed for {vm_id}: {exc}", file=sys.stderr)

    print("\nTimings:")
    for stage, seconds in timings.items():
        print(f"  {stage}: {_fmt(seconds)}")
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
