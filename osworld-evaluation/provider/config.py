"""Gravix provider configuration.

All values are read from environment variables so the provider can be retargeted
(public Gravix cloud vs. a self-hosted deployment) without code changes.

Required:
  GRAVIXLAYER_API_KEY           API key, read by the gravixlayer SDK.
  GRAVIX_OSWORLD_TEMPLATE       Name of the template to launch episodes from.
                                Must ship the OSWorld in-guest server; build one
                                with `python -m desktop_env.providers.gravix.build_template`.
                                Without it allocation fails fast unless
                                GRAVIX_ALLOW_DEFAULT_TEMPLATE=1.
  GRAVIX_OSWORLD_SNAPSHOT       Optional saved snapshot used as the restore
                                base when DesktopEnv reverts to `init_state`
                                (the same role other cloud providers' snapshot variables play). A snapshot built
                                by build_template.py wins over the template.

Optional (routing, self-hosted deployments):
  GRAVIXLAYER_BASE_URL          Control-plane API base URL (default
                                https://api.gravixlayer.ai).
  GRAVIXLAYER_CLOUD             Cloud for placement (default gravix).
  GRAVIXLAYER_REGION            Region for placement (default us-central-1); the
                                DesktopEnv --region flag overrides it.
  GRAVIX_TRANSPORT              Guest-reachability transport: "ssh" (default —
                                an `ssh -L` process through the SSH gateway) or
                                "weburl" (per-port HTTPS service URLs +
                                loopback proxies; no SSH anywhere).
  GRAVIX_SSH_HOST               SSH gateway hostname (default ssh.gravixlayer.ai;
                                the enable_ssh response's host wins when set).
  GRAVIX_SSH_PORT               SSH gateway port override (default from the
                                API response, else 22).
  GRAVIX_WEBURL_SERVICE_TTL     weburl mode: seconds a published service stays
                                routed (default 86400, the API max).

Optional (lifecycle):
  GRAVIX_LAUNCH_TIMEOUT_SEC     Wait budget for a runtime to reach `running`.
                                Default 300.
  GRAVIX_READY_TIMEOUT_SEC      Wait budget for the in-guest :5000 server.
                                Default 300.
  GRAVIX_SSH_READY_TIMEOUT_SEC  Wait budget for the SSH gateway session to
                                accept the freshly minted key. Default 120.
  GRAVIX_SNAPSHOT_TIMEOUT_SEC   Wait budget for save_state snapshots to go
                                active. Default 600.
  GRAVIX_DELETE_RETRY_SEC       Deadline for riding out "state change in
                                progress" on delete. Default 180.
  GRAVIX_SKIP_READY_CHECK       "1" skips the :5000 readiness probe.
  GRAVIX_SNAPSHOT_KIND          "cold" (disk only, default) or "hot" (memory +
                                disk — restores the live desktop session).
  GRAVIX_ALLOW_DEFAULT_TEMPLATE "1" allows launching the SDK default template
                                (no OSWorld server; control-plane smoke only).
  SCREEN_WIDTH / SCREEN_HEIGHT  Requested desktop resolution; applied live via
                                RANDR on boot and on every start_emulator.
"""
from __future__ import annotations

import os
from typing import Optional

API_KEY: Optional[str] = os.environ.get("GRAVIXLAYER_API_KEY") or None
BASE_URL: Optional[str] = os.environ.get("GRAVIXLAYER_BASE_URL") or None
CLOUD: Optional[str] = os.environ.get("GRAVIXLAYER_CLOUD") or None
REGION: Optional[str] = os.environ.get("GRAVIXLAYER_REGION") or None

OSWORLD_TEMPLATE: Optional[str] = os.environ.get("GRAVIX_OSWORLD_TEMPLATE") or None
OSWORLD_SNAPSHOT: Optional[str] = os.environ.get("GRAVIX_OSWORLD_SNAPSHOT") or None
ALLOW_DEFAULT_TEMPLATE = os.environ.get("GRAVIX_ALLOW_DEFAULT_TEMPLATE") == "1"

_transport = os.environ.get("GRAVIX_TRANSPORT", "ssh").strip().lower()
TRANSPORT = _transport if _transport in ("ssh", "weburl") else "ssh"

SSH_HOST: Optional[str] = os.environ.get("GRAVIX_SSH_HOST") or None
SSH_PORT: Optional[int] = (
    int(os.environ["GRAVIX_SSH_PORT"]) if os.environ.get("GRAVIX_SSH_PORT") else None
)

WEBURL_SERVICE_TTL = int(os.environ.get("GRAVIX_WEBURL_SERVICE_TTL", "86400"))

LAUNCH_TIMEOUT_SEC = float(os.environ.get("GRAVIX_LAUNCH_TIMEOUT_SEC", "300"))
READY_TIMEOUT_SEC = float(os.environ.get("GRAVIX_READY_TIMEOUT_SEC", "300"))
SSH_READY_TIMEOUT_SEC = float(os.environ.get("GRAVIX_SSH_READY_TIMEOUT_SEC", "120"))
SNAPSHOT_TIMEOUT_SEC = float(os.environ.get("GRAVIX_SNAPSHOT_TIMEOUT_SEC", "600"))
DELETE_RETRY_SEC = float(os.environ.get("GRAVIX_DELETE_RETRY_SEC", "180"))
SKIP_READY_CHECK = os.environ.get("GRAVIX_SKIP_READY_CHECK") == "1"

_snapshot_kind = os.environ.get("GRAVIX_SNAPSHOT_KIND", "cold").strip().lower()
SNAPSHOT_KIND = _snapshot_kind if _snapshot_kind in ("cold", "hot") else "cold"

SCREEN_WIDTH = int(os.environ.get("SCREEN_WIDTH", "1920"))
SCREEN_HEIGHT = int(os.environ.get("SCREEN_HEIGHT", "1080"))

# OSWorld in-guest service ports. Kept constant across providers so the
# DesktopEnv controllers don't care which backend they run on. The provider
# maps each of them to a loopback port on the host via an SSH tunnel.
SERVER_PORT = 5000
CHROMIUM_PORT = 9222          # host-visible CDP port
GUEST_CDP_PORT = 1337         # the port OSWorld task configs launch Chrome on
NOVNC_PORT = 6080
VLC_PORT = 8080

# Runtime metadata stamped on every runtime this process creates, so another
# process (or the console) can find and reap runtimes this harness leaked.
RUNTIME_LABELS = {"osworld.managed": "true"}


def screen_size() -> tuple[int, int]:
    return (SCREEN_WIDTH, SCREEN_HEIGHT)


def runtime_metadata() -> dict:
    """Metadata stamped on every runtime this process creates."""
    md = dict(RUNTIME_LABELS)
    run_id = os.environ.get("OSWORLD_RUN_ID")
    if run_id:
        md["osworld.run_id"] = run_id
    return md
