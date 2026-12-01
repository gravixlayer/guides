"""Gravix implementation of the OSWorld ``Provider`` interface.

Maps the five abstract methods onto Gravix runtimes. A Gravix runtime *is* the
desktop: the OSWorld template boots a GNOME session on Xvfb and the OSWorld
guest Flask server via systemd, so nothing has to be launched here. This
provider

  start_emulator      -> wait for the runtime, resize the live X screen to the
                         requested geometry, open an SSH tunnel for the four
                         OSWorld ports, wait for the in-guest :5000 server
  get_ip_address      -> ``127.0.0.1:<server>:<chromium>:<vnc>:<vlc>``
                         (loopback tunnel ports)
  save_state          -> create a named snapshot (``cold`` disk-only or ``hot``
                         memory+disk — the latter restores the running desktop
                         session itself)
  revert_to_snapshot  -> create a fresh runtime from the snapshot, then kill
                         the old one
  stop_emulator       -> close the tunnel, kill the runtime

``path_to_vm`` holds the runtime UUID for the duration of an episode; on
``revert_to_snapshot`` a new UUID is returned and DesktopEnv reroutes to it.

The returned address follows the Docker/Daytona convention so the standard
controllers keep using ``http://127.0.0.1:<port>``.
"""
from __future__ import annotations

import logging
import re
import threading
import time
from typing import Optional

import requests

from desktop_env.providers.base import Provider
from desktop_env.providers.gravix import config
from desktop_env.providers.gravix.client import get_client
from desktop_env.providers.gravix.lifecycle import (
    SCREEN_METADATA_KEY,
    create_runtime,
    create_snapshot,
    delete_runtime,
    ensure_screen_size,
    get_screen_size,
    resolve_source,
    screen_size_of_runtime,
    wait_running,
)
from desktop_env.providers.gravix.tunnel import (
    GuestPorts,
    LocalPorts,
    SshTunnel,
    TunnelPorts,
)
from desktop_env.providers.gravix.weburl import WebUrlTunnel

logger = logging.getLogger("desktopenv.providers.gravix.provider")
logger.setLevel(logging.INFO)

# Guest-side endpoints the transport forwards to. `chromium` is the port
# OSWorld task configs hand to Chrome (--remote-debugging-port=1337); the
# transport remaps it to the host's conventional 9222. SSH forwards to
# guest loopback (Chrome sees a localhost Host); web-url's service edge
# rewrites Host to the guest IP — both are authorities Chrome accepts, so
# no in-guest CDP relay is needed on either transport.
GUEST_PORTS = GuestPorts(
    server=config.SERVER_PORT,
    chromium=config.GUEST_CDP_PORT,
    vnc=config.NOVNC_PORT,
    vlc=config.VLC_PORT,
)

# Host-side ports the tunnel prefers (walked upward when taken).
PREFERRED_LOCAL_PORTS = LocalPorts(
    server=config.SERVER_PORT,
    chromium=config.CHROMIUM_PORT,
    vnc=config.NOVNC_PORT,
    vlc=config.VLC_PORT,
)


def _wait_for_server(local_server_port: int, timeout: float) -> None:
    """Poll the tunneled OSWorld server until ``/screenshot`` returns 200.

    ``/screenshot`` is the strictest probe: it requires the Flask server, an
    answering X server and a live framebuffer all at once — the whole chain an
    episode needs.
    """
    url = f"http://127.0.0.1:{local_server_port}/screenshot"
    deadline = time.monotonic() + timeout
    last_err: Optional[str] = None
    while time.monotonic() < deadline:
        try:
            r = requests.get(url, timeout=(10, 10))
            if r.status_code == 200:
                logger.info("OSWorld in-guest server is ready at %s", url)
                return
            last_err = f"HTTP {r.status_code}"
        except Exception as e:  # noqa: BLE001 — accept any connect-time error
            last_err = type(e).__name__
        logger.info("Waiting for OSWorld server at %s (last: %s)…", url, last_err)
        time.sleep(3)
    raise TimeoutError(
        f"OSWorld in-guest server at {url} not ready after {timeout:.0f}s "
        f"(last={last_err}). Inspect osworld-server logs inside the runtime "
        "(journalctl -u osworld_server.service), make sure the template was "
        "built by build_template.py, or set GRAVIX_SKIP_READY_CHECK=1 to skip "
        "this probe."
    )


def _parse_gateway(connect_cmd: Optional[str]) -> tuple[Optional[str], Optional[int]]:
    """Extract the SSH gateway host and port from the enable_ssh response."""
    if not connect_cmd:
        return None, None
    host_match = re.search(r"@(?P<host>[^\s]+)", connect_cmd)
    host = host_match.group("host") if host_match else None
    port_match = re.search(r"(?:^|\s)-p\s+(?P<port>\d+)(?:\s|$)", connect_cmd)
    port = int(port_match.group("port")) if port_match else None
    return host, port


class GravixProvider(Provider):
    def __init__(self, region: Optional[str] = None) -> None:
        super().__init__(region=region)
        self._client = None
        self._tunnel = None  # SshTunnel | WebUrlTunnel
        self._local_ports: Optional[TunnelPorts] = None
        self._active_id: Optional[str] = None

    # ------------------------------------------------------------------ #
    #                            Helpers                                 #
    # ------------------------------------------------------------------ #

    def _get_client(self):
        """Gravix client, constructed lazily so instantiation needs no credentials."""
        if self._client is None:
            self._client = get_client(self.region)
        return self._client

    def _close_tunnel(self) -> None:
        if self._tunnel is not None:
            self._tunnel.close()
        self._tunnel = None
        self._local_ports = None
        self._active_id = None

    # ------------------------------------------------------------------ #
    #                            Lifecycle                               #
    # ------------------------------------------------------------------ #

    def start_emulator(self, path_to_vm: str, headless: bool, os_type: str = "Ubuntu", *args, **kwargs):
        """Wait for the runtime, size the desktop, open the tunnel, probe :5000."""
        client = self._get_client()
        try:
            wait_running(client, path_to_vm)

            # Bring the live X screen to the geometry the episode requested —
            # stamped into runtime metadata by the manager, falling back to
            # the env default. This is a RANDR resize: the desktop does not
            # need rebuilding or a recreate when --screen_size changes
            # between episodes.
            ensure_screen_size(client, path_to_vm, screen_size_of_runtime(client, path_to_vm))

            self._close_tunnel()
            if config.TRANSPORT == "weburl":
                tunnel = WebUrlTunnel()
                # Service publication is a single control-plane call per
                # port — unlike the SSH gateway it needs no readiness grace.
                local_ports = tunnel.allocate_and_open(
                    client,
                    path_to_vm,
                    GUEST_PORTS,
                    preferred=PREFERRED_LOCAL_PORTS,
                )
            else:
                ssh = client.runtime.enable_ssh(path_to_vm)
                gateway_host = config.SSH_HOST or _parse_gateway(ssh.connect_cmd)[0] or "ssh.gravixlayer.ai"
                gateway_port = config.SSH_PORT or _parse_gateway(ssh.connect_cmd)[1] or (ssh.port or 22)
                username = getattr(ssh, "username", "") or "agent"
                private_key = getattr(ssh, "private_key", None)
                if not private_key:
                    raise RuntimeError(
                        "Gravix enable_ssh returned no private key; cannot open the "
                        "OSWorld port tunnel. Check the deployment's SSH support."
                    )

                tunnel = SshTunnel()
                # enable_ssh returns once the key is minted; the gateway session
                # can still be propagating, so the first `ssh -L` attempt may
                # stall. Retry the open inside a bounded budget.
                ssh_deadline = time.monotonic() + config.SSH_READY_TIMEOUT_SEC
                while True:
                    try:
                        local_ports = tunnel.allocate_and_open(
                            private_key,
                            username,
                            GUEST_PORTS,
                            preferred=PREFERRED_LOCAL_PORTS,
                            host=gateway_host,
                            port=gateway_port,
                        )
                        break
                    except RuntimeError as exc:
                        if time.monotonic() >= ssh_deadline:
                            raise
                        logger.info(
                            "Gravix SSH tunnel not ready yet (%s); retrying…", exc
                        )
                        time.sleep(3)
            self._tunnel = tunnel
            self._local_ports = local_ports
            self._active_id = path_to_vm

            if not config.SKIP_READY_CHECK:
                _wait_for_server(local_ports.server, config.READY_TIMEOUT_SEC)
            else:
                logger.warning("GRAVIX_SKIP_READY_CHECK=1 — not probing tunneled :5000")

        except BaseException:
            # BaseException so Ctrl-C mid-bootstrap (KeyboardInterrupt) still
            # tears down the paid runtime instead of leaking it.
            self._close_tunnel()
            delete_runtime(client, path_to_vm, raise_on_failure=False)
            raise

    def get_ip_address(self, path_to_vm: str) -> str:
        """Return ``127.0.0.1:<server>:<chromium>:<vnc>:<vlc>`` (tunnel ports).

        ``127.0.0.1`` rather than ``localhost``: on hosts where ``localhost``
        resolves to ``::1`` first, a v6 listener on the same port (e.g. a
        platform service bound to ``*:5000``) would answer instead of the
        tunnel's IPv4 bind.
        """
        if self._tunnel is None or not self._tunnel.alive or self._local_ports is None:
            raise RuntimeError(
                f"VM not started - Gravix {config.TRANSPORT} tunnel not established"
            )
        if self._active_id != path_to_vm:
            raise RuntimeError(
                f"Gravix tunnel is bound to runtime {self._active_id}, not "
                f"{path_to_vm}; call start_emulator first"
            )

        server, chromium, vnc, vlc = self._local_ports
        novnc_url = f"http://127.0.0.1:{vnc}/vnc.html"
        logger.info("=" * 80)
        logger.info("🖥️  Local noVNC Web Access URL: %s", novnc_url)
        logger.info("🆔 Runtime ID: %s", path_to_vm)
        logger.info("=" * 80)
        print(f"\n🌐 Local noVNC Web Access URL: {novnc_url}")
        print("📍 Open it in a browser for remote desktop access\n")

        return f"127.0.0.1:{server}:{chromium}:{vnc}:{vlc}"

    # ------------------------------------------------------------------ #
    #                            Snapshots                               #
    # ------------------------------------------------------------------ #

    def save_state(self, path_to_vm: str, snapshot_name: Optional[str]) -> str:
        """Snapshot the running runtime — a real, named, restorable snapshot.

        ``GRAVIX_SNAPSHOT_KIND=hot`` captures memory + disk so a restore
        resumes the live desktop session (windows, apps and all); the default
        ``cold`` captures disk only. A missing name (DesktopEnv's ``_save_state``
        default) gets an auto-generated one.
        """
        name = snapshot_name or f"osworld-{path_to_vm[:8]}-{int(time.time())}"
        logger.info("Snapshotting Gravix runtime %s as %r…", path_to_vm, name)
        return create_snapshot(self._get_client(), path_to_vm, name)

    def revert_to_snapshot(self, path_to_vm: str, snapshot_name: str) -> str:
        """Replace the runtime with a fresh one restored from ``snapshot_name``.

        DesktopEnv's generic ``init_state`` resolves to GRAVIX_OSWORLD_SNAPSHOT
        when set, else to GRAVIX_OSWORLD_TEMPLATE. The current tunnel is closed
        first so no traffic reaches the old runtime during the swap. The
        replacement is created before the old runtime is killed on a daemon
        thread, so a failed create leaves the current one intact.
        """
        if snapshot_name in (None, "", "init_state"):
            # DesktopEnv's generic base sentinel (or a missing name) resolves
            # to GRAVIX_OSWORLD_SNAPSHOT when set, else GRAVIX_OSWORLD_TEMPLATE.
            source = resolve_source()
        else:
            source = {"snapshot": snapshot_name}

        client = self._get_client()
        try:
            screen_size = get_screen_size(client, path_to_vm)
        except Exception as e:  # noqa: BLE001 — geometry is best-effort
            logger.warning("Could not read runtime %s resolution (%s); keeping default", path_to_vm, e)
            screen_size = config.screen_size()

        logger.info("Reverting %s by restoring from %s before deletion…", path_to_vm, source)
        self._close_tunnel()
        new_id = create_runtime(
            client,
            source,
            metadata={
                **config.runtime_metadata(),
                "osworld.restored_from": path_to_vm,
                # Carry the episode geometry onto the replacement so a later
                # start_emulator on another process applies the same size.
                SCREEN_METADATA_KEY: f"{screen_size[0]}x{screen_size[1]}",
            },
        )
        try:
            ensure_screen_size(client, new_id, screen_size)
        except Exception as e:  # noqa: BLE001 — the probe will surface a dead desktop
            logger.warning("Resolution restore on %s failed: %s", new_id, e)

        threading.Thread(
            target=delete_runtime,
            args=(client, path_to_vm, False),
            name=f"gravix-delete-{path_to_vm[:8]}",
            daemon=True,
        ).start()
        logger.info("Restored Gravix runtime %s from %s", new_id, source)
        return new_id

    # ------------------------------------------------------------------ #
    #                            Teardown                                #
    # ------------------------------------------------------------------ #

    def stop_emulator(self, path_to_vm: str, *args, **kwargs):
        logger.info("Deleting Gravix runtime %s…", path_to_vm)
        self._close_tunnel()
        delete_runtime(self._get_client(), path_to_vm, raise_on_failure=True)
