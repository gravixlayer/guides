"""Gravix runtime lifecycle helpers shared by the provider and the manager.

There is exactly one way to create, one way to delete, and one way to snapshot
a runtime in this package, so retry, labelling and error translation behave
identically whether DesktopEnv allocates through ``VMManager.get_vm_path`` or
replaces a runtime through ``Provider.revert_to_snapshot``.
"""
from __future__ import annotations

import logging
import time
from typing import Optional

from desktop_env.providers.gravix import config

logger = logging.getLogger("desktopenv.providers.gravix.lifecycle")

_DELETE_POLL_INTERVAL_SEC = 6.0
_RUNNING_POLL_INTERVAL_SEC = 3.0
_SNAPSHOT_POLL_INTERVAL_SEC = 5.0

__all__ = [
    "create_runtime",
    "delete_runtime",
    "create_snapshot",
    "resolve_source",
    "wait_running",
    "ensure_screen_size",
    "get_screen_size",
    "screen_size_of_runtime",
    "is_transient_error",
    "SCREEN_METADATA_KEY",
]

# Runtime metadata key carrying the requested desktop geometry. The
# manager stamps it at allocate time and the provider reads it back in
# start_emulator, so an episode's --screen_size survives process restarts.
SCREEN_METADATA_KEY = "osworld.screen"


def resolve_source(template: Optional[str] = None) -> dict:
    """Pick the create source; fail fast when neither is configured.

    A bare default template has no OSWorld server, so a run against it would
    only fail later and less clearly at the readiness probe. A snapshot takes
    precedence over a template because it is the base DesktopEnv reverts to.
    """
    if config.OSWORLD_SNAPSHOT:
        return {"snapshot": config.OSWORLD_SNAPSHOT}
    chosen = template or config.OSWORLD_TEMPLATE
    if chosen:
        return {"template": chosen}
    if config.ALLOW_DEFAULT_TEMPLATE:
        logger.warning(
            "GRAVIX_OSWORLD_TEMPLATE is not set — launching the SDK default "
            "template. It has no OSWorld server, so the readiness probe will "
            "fail unless GRAVIX_SKIP_READY_CHECK=1."
        )
        return {"template": "base-small"}
    raise RuntimeError(
        "Neither GRAVIX_OSWORLD_TEMPLATE nor GRAVIX_OSWORLD_SNAPSHOT is set. "
        "Build the OSWorld image with "
        "`python -m desktop_env.providers.gravix.build_template --name osworld` "
        "and export GRAVIX_OSWORLD_TEMPLATE (or set GRAVIX_ALLOW_DEFAULT_TEMPLATE=1 "
        "for a control-plane-only smoke test)."
    )


def is_transient_error(err: Exception) -> bool:
    """True for control-plane errors worth retrying."""
    msg = str(err).lower()
    if any(k in msg for k in ("404", "not found", "401", "403", "unauthorized", "forbidden", "invalid")):
        return False
    return any(
        k in msg
        for k in (
            "timeout", "timed out", "connection", "reset", "502", "503", "504",
            "temporarily", "unavailable", "too many", "429", "rate limit", "eof",
        )
    )


def create_runtime(client, source: dict, *, timeout_seconds: Optional[int] = None,
                   metadata: Optional[dict] = None) -> str:
    """Create a runtime from a template or snapshot, returning its UUID."""
    kwargs = dict(source)
    if timeout_seconds:
        kwargs["timeout_seconds"] = timeout_seconds
    if metadata is not None:
        kwargs["metadata"] = metadata
    runtime = client.runtime.create(**kwargs)
    runtime_id = runtime.runtime_id
    wait_running(client, runtime_id)
    return runtime_id


def wait_running(client, runtime_id: str, timeout: float = config.LAUNCH_TIMEOUT_SEC) -> None:
    """Block until the runtime reports a running status."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        runtime = client.runtime.get(runtime_id)
        status = (getattr(runtime, "status", "") or "").lower()
        if status in ("running", "ready", "active"):
            return
        if status in ("failed", "error", "killed", "stopped", "terminated"):
            raise RuntimeError(f"Gravix runtime {runtime_id} entered terminal state {status!r}")
        time.sleep(_RUNNING_POLL_INTERVAL_SEC)
    raise TimeoutError(
        f"Gravix runtime {runtime_id} not running after {timeout:.0f}s"
    )


def delete_runtime(client, runtime_id: str, raise_on_failure: bool) -> None:
    """Kill a runtime, riding out "state change in progress" phases.

    A runtime mid-start or mid-snapshot rejects deletion; retry against a
    deadline. Not-found means it is already gone, which is success here.
    """
    deadline = time.monotonic() + config.DELETE_RETRY_SEC
    last_err: Optional[Exception] = None
    while True:
        try:
            client.runtime.kill(runtime_id)
            return
        except Exception as e:  # noqa: BLE001
            message = str(e).lower()
            if (
                "not found" in message
                or "notfound" in message
                or "404" in message
                or "already terminated" in message
                or "already stopped" in message
                or "already killed" in message
            ):
                # Termination is the desired end state — a runtime already
                # there is success, however it worded the fact.
                logger.info("Gravix runtime %s already gone: %s", runtime_id, e)
                return
            last_err = e
            if "state change in progress" in message and time.monotonic() < deadline:
                logger.info("Runtime %s busy, retrying delete…", runtime_id)
                time.sleep(_DELETE_POLL_INTERVAL_SEC)
                continue
            break
    logger.error("Failed to delete Gravix runtime %s: %s", runtime_id, last_err)
    if raise_on_failure:
        raise last_err


def create_snapshot(client, runtime_id: str, name: str,
                    kind: Optional[str] = None) -> str:
    """Snapshot a running runtime and wait until the snapshot is active."""
    snap = client.snapshots.create(
        runtime_id,
        name=name,
        kind=kind or config.SNAPSHOT_KIND,
        description="OSWorld episode snapshot",
    )
    snapshot_name = getattr(snap, "name", None) or name
    state = (getattr(snap, "state", "") or "").lower()
    if state in ("active", "ready"):
        logger.info("Gravix snapshot %s is active", snapshot_name)
        return snapshot_name

    deadline = time.monotonic() + config.SNAPSHOT_TIMEOUT_SEC
    while time.monotonic() < deadline:
        current = client.snapshots.get(snapshot_name)
        state = (getattr(current, "state", "") or "").lower()
        if state in ("active", "ready"):
            logger.info("Gravix snapshot %s is active", snapshot_name)
            return snapshot_name
        if state in ("error", "failed"):
            raise RuntimeError(f"Gravix snapshot {snapshot_name} entered {state} state")
        logger.info(
            "Waiting for Gravix snapshot %s to become active (state=%s)…",
            snapshot_name, state,
        )
        time.sleep(_SNAPSHOT_POLL_INTERVAL_SEC)
    raise TimeoutError(
        f"Gravix snapshot {snapshot_name} not active after {config.SNAPSHOT_TIMEOUT_SEC:.0f}s"
    )


def ensure_screen_size(client, runtime_id: str, screen_size: tuple[int, int]) -> None:
    """Set the live desktop geometry via RANDR when it differs.

    Gravix's display plane resizes the X screen live — no rebuild or recreate
    needed (unlike create-time-only VNC resolutions on other backends).
    """
    width, height = screen_size
    try:
        info = client.runtime.desktop.info(runtime_id)
    except Exception as exc:  # noqa: BLE001 — display may not be attached yet
        logger.debug("desktop.info failed on %s (%s); enabling display", runtime_id, exc)
        info = None

    if info is None or not info.get("enabled"):
        client.runtime.desktop.enable(runtime_id, width=width, height=height)
        return

    displays = info.get("displays") or []
    primary = next((d for d in displays if d.get("primary") or d.get("is_active")), None)
    if primary is None and displays:
        primary = displays[0]
    cur = None
    if primary:
        cur = (primary.get("width"), primary.get("height"))
    elif info.get("width") and info.get("height"):
        cur = (info.get("width"), info.get("height"))
    if cur == (width, height):
        return
    client.runtime.desktop.resize(runtime_id, width=width, height=height)
    logger.info("Gravix desktop on %s resized live to %sx%s", runtime_id, width, height)


def screen_size_of_runtime(client, runtime_id: str) -> tuple[int, int]:
    """Geometry requested for this runtime at allocate time.

    Falls back to the module config when the metadata key is absent or
    malformed — a runtime created without the key simply uses the env default.
    """
    try:
        runtime = client.runtime.get(runtime_id)
    except Exception:
        return config.screen_size()
    raw = (getattr(runtime, "metadata", None) or {}).get(SCREEN_METADATA_KEY)
    if isinstance(raw, str):
        try:
            w, h = raw.lower().split("x", 1)
            return int(w), int(h)
        except ValueError:
            pass
    return config.screen_size()


def get_screen_size(client, runtime_id: str) -> tuple[int, int]:
    """Recover the runtime's live desktop geometry."""
    info = client.runtime.desktop.info(runtime_id)
    displays = info.get("displays") or []
    primary = next((d for d in displays if d.get("primary") or d.get("is_active")), None)
    if primary is None and displays:
        primary = displays[0]
    if primary and primary.get("width") and primary.get("height"):
        return int(primary["width"]), int(primary["height"])
    if info.get("width") and info.get("height"):
        return int(info["width"]), int(info["height"])
    raise RuntimeError(f"Cannot determine the desktop resolution of runtime {runtime_id}")
