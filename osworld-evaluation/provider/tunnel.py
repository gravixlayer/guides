"""Gravix SSH tunneling utilities for OSWorld provider ports.

Maps the in-guest OSWorld services onto loopback-only localhost ports through
the Gravix SSH gateway. `SshTunnel.open` takes the private key returned by the
runtime's `enable_ssh` call, allocates local ports by walking upward from each
conventional port, and owns the `ssh -N -L` process until `close()` tears it
down.

Because `ssh -L` binds inside the guest's network namespace, local port 9222 is
forwarded straight to the guest's CDP port (1337) — no in-guest CDP relay is
needed, and Chrome sees a `localhost` Host header, which it accepts.
"""
from __future__ import annotations

import logging
import os
import platform
import shutil
import socket
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from typing import IO, NamedTuple, Optional

logger = logging.getLogger("desktopenv.providers.gravix.tunnel")
logger.setLevel(logging.INFO)

# Guest-side service ports the tunnel forwards to. `chromium` points at the
# port OSWorld task configs pass to Chrome's --remote-debugging-port (1337),
# not the host-visible 9222 — the remap is the whole point of the tunnel.
class GuestPorts(NamedTuple):
    server: int
    chromium: int
    vnc: int
    vlc: int


# Host-side ports the tunnel binds (walked upward when taken). These are the
# numbers DesktopEnv's controllers are told to dial.
class LocalPorts(NamedTuple):
    server: int
    chromium: int
    vnc: int
    vlc: int


TunnelPorts = LocalPorts

TUNNEL_START_TIMEOUT_SEC = 30.0
TUNNEL_POLL_INTERVAL_SEC = 0.2
LOCK_TIMEOUT = 15.0
STDERR_TAIL_BYTES = 4096
TUNNEL_RESPAWN_BACKOFF_SEC = 1.0
TUNNEL_RESPAWN_BACKOFF_MAX_SEC = 30.0
TUNNEL_RESPAWN_STABLE_SEC = 60.0


def _get_lock_file() -> Path:
    """One lock per uid per host so parallel envs can't double-bind a port."""
    uid = os.getuid() if hasattr(os, "getuid") else 0
    if platform.system() == "Windows":
        base = Path(tempfile.gettempdir())
    else:
        base = Path("/tmp")
    return base / f"gravix-osworld-ports-{uid}.lock"


class FileLock:
    """Minimal exclusive lock; filelock is a hard dependency of OSWorld."""

    def __init__(self, path: str, timeout: float) -> None:
        from filelock import FileLock as _FileLock

        self._inner = _FileLock(path, timeout=timeout)

    def __enter__(self):
        return self._inner.__enter__()

    def __exit__(self, *exc):
        return self._inner.__exit__(*exc)


def _port_is_taken(port: int) -> bool:
    """True when an existing listener answers on ``127.0.0.1:port``.

    A successful bind does not prove ownership: platforms that allow a
    specific-address bind alongside a wildcard listener (e.g. macOS with
    ``SO_REUSEADDR``) deliver incoming connections to the wildcard socket —
    not ours. A connect probe catches listeners a bind test cannot see.
    """
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            return True
    except OSError:
        return False


def _get_available_port(preferred: int, taken: set[int]) -> int:
    """Walk upward from `preferred` to a bindable loopback port.

    ``preferred=0`` asks the kernel for an ephemeral port directly.
    """
    if preferred == 0 and 0 not in taken:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("127.0.0.1", 0))
            return s.getsockname()[1]
    port = max(preferred, 1)
    for _ in range(1000):
        if port in taken:
            port += 1
            continue
        # Probe before binding: a bound-but-not-listening socket wins the
        # kernel's demux over a wildcard listener, which would mask the very
        # conflict this check exists to find.
        if _port_is_taken(port):
            port += 1
            continue
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.bind(("127.0.0.1", port))
                return port
        except OSError:
            port += 1
    raise RuntimeError("Could not find a free local port for the Gravix SSH tunnel")


class SshTunnel:
    """Own a Gravix SSH local-forwarding process (`ssh -N -L …`)."""

    def __init__(self) -> None:
        self._proc: Optional[subprocess.Popen] = None
        self._argv: Optional[list[str]] = None
        self._spawned_at: float = 0.0
        self._closing = threading.Event()
        self._stderr_sink: Optional[IO[bytes]] = None
        self._stderr_path: Optional[Path] = None
        self._key_path: Optional[Path] = None

    @property
    def alive(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def open(
        self,
        private_key: str,
        user: str,
        guest_ports: GuestPorts,
        local_ports: LocalPorts,
        *,
        host: str,
        port: int,
    ) -> LocalPorts:
        """Start `ssh -N -L` forwarding `local_ports` → `guest_ports`.

        The `guest_ports` and `local_ports` NamedTuples are positional — the
        guest's CDP port (1337) need not equal the host's (9222).
        """
        if shutil.which("ssh") is None:
            raise RuntimeError(
                "`ssh` binary not found on PATH — required by the Gravix provider"
            )

        self.close()
        self._closing.clear()
        key_path = self._write_key(private_key)

        forwards = tuple(zip(local_ports, guest_ports))
        argv = [
            "ssh",
            "-i", str(key_path),
            "-o", "BatchMode=yes",
            "-o", "IdentitiesOnly=yes",
            "-o", "StrictHostKeyChecking=no",
            "-o", "UserKnownHostsFile=/dev/null",
            "-o", "ServerAliveInterval=30",
            "-o", "ServerAliveCountMax=3",
            "-o", "ExitOnForwardFailure=yes",
            "-p", str(port),
            "-N",
        ]
        for local_port, guest_port in forwards:
            argv.extend(["-L", f"127.0.0.1:{local_port}:127.0.0.1:{guest_port}"])
        argv.append(f"{user}@{host}")

        logger.info("Opening Gravix SSH tunnel forwards: %s", forwards)
        self._argv = argv
        try:
            self._spawn()
        except OSError:
            self.close()
            raise

        first_local_port = local_ports[0]
        deadline = time.monotonic() + TUNNEL_START_TIMEOUT_SEC
        while time.monotonic() < deadline:
            return_code = self._proc.poll()
            if return_code is not None:
                message = (
                    "Gravix SSH tunnel exited before forwarding became ready "
                    f"with status {return_code}; the SSH gateway may have refused "
                    "TCP forwarding — see GRAVIX_GUIDELINE.md"
                )
                error = self._failure_message(message)
                self.close()
                raise RuntimeError(error)
            try:
                with socket.create_connection(("127.0.0.1", first_local_port), timeout=1):
                    self._start_supervisor()
                    return local_ports
            except OSError:
                time.sleep(TUNNEL_POLL_INTERVAL_SEC)

        error = self._failure_message("Gravix SSH tunnel listener never appeared")
        self.close()
        raise RuntimeError(error)

    def _spawn(self) -> None:
        """Start one `ssh` process from ``self._argv`` with a fresh stderr sink."""
        stderr_sink = self._open_stderr_sink()
        try:
            self._proc = subprocess.Popen(
                self._argv,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=stderr_sink,
            )
        except OSError:
            try:
                stderr_sink.close()
            except OSError:
                pass
            raise
        self._spawned_at = time.monotonic()

    def _start_supervisor(self) -> None:
        threading.Thread(
            target=self._supervise, name="gravix-ssh-supervisor", daemon=True
        ).start()

    def _supervise(self) -> None:
        """Respawn the `ssh` process while the tunnel is meant to stay open.

        An exit under an open tunnel is always an outage — the gateway
        dropped the session or the network blinked — and without a respawn
        every guest endpoint (screenshots, setup, execution, recording)
        fails for the rest of the episode. Backoff doubles on repeated
        churn and resets after a stable stretch. ``close()`` and a later
        ``open()`` (which replaces ``self._proc``) both end the loop.
        """
        backoff = TUNNEL_RESPAWN_BACKOFF_SEC
        while True:
            proc = self._proc
            if proc is None or self._argv is None:
                return
            proc.wait()
            if self._closing.is_set() or self._proc is not proc:
                return
            uptime = time.monotonic() - self._spawned_at
            if uptime > TUNNEL_RESPAWN_STABLE_SEC:
                backoff = TUNNEL_RESPAWN_BACKOFF_SEC
            else:
                backoff = min(backoff * 2, TUNNEL_RESPAWN_BACKOFF_MAX_SEC)
            logger.warning(
                "Gravix SSH tunnel exited after %.1fs (status %s); respawning in %.0fs",
                uptime,
                proc.returncode,
                backoff,
            )
            self._close_stderr_sink()
            if self._closing.wait(backoff):
                return
            # A re-open() cleared the flag — only respawn while this
            # supervisor's tunnel is still the live one.
            if self._proc is not proc or self._argv is None:
                return
            try:
                self._spawn()
            except OSError as exc:
                # Keep self._proc on the dead process: the next pass waits
                # on it (already exited), re-passes the guards, and retries
                # with the escalated backoff rather than a hot loop or a
                # permanently unsupervised tunnel.
                logger.warning("Gravix SSH tunnel respawn failed: %s; retrying", exc)
                if self._closing.wait(backoff):
                    return
                continue
            logger.info("Gravix SSH tunnel respawned")
            # close() can race the respawn: it captured the dead proc
            # before _spawn published this one — a closing flag seen now
            # means the new process must not leak under a closed tunnel.
            if self._closing.is_set():
                leaked = self._proc
                self._proc = None
                if leaked is not None:
                    leaked.terminate()
                    try:
                        leaked.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        leaked.kill()
                        leaked.wait()
                return

    def allocate_and_open(
        self,
        private_key: str,
        user: str,
        guest_ports: GuestPorts,
        *,
        preferred: LocalPorts,
        host: str,
        port: int,
    ) -> LocalPorts:
        """Allocate free loopback ports under the shared lock, then open.

        Holding the port-allocation lock across `ssh` spawn keeps two workers
        started in lockstep from racing onto the same local port.
        """
        lock = FileLock(str(_get_lock_file()), timeout=LOCK_TIMEOUT)
        with lock:
            taken: set[int] = set()

            def allocate(wanted: int) -> int:
                found = _get_available_port(wanted, taken)
                taken.add(found)
                return found

            local = LocalPorts(
                server=allocate(preferred.server),
                chromium=allocate(preferred.chromium),
                vnc=allocate(preferred.vnc),
                vlc=allocate(preferred.vlc),
            )
            return self.open(private_key, user, guest_ports, local, host=host, port=port)

    def _write_key(self, private_key: str) -> Path:
        if not private_key.strip():
            raise RuntimeError("Gravix enable_ssh returned an empty private key")
        handle = tempfile.NamedTemporaryFile(
            mode="w", prefix="gravix-osworld-ssh-", suffix=".key", delete=False
        )
        handle.write(private_key if private_key.endswith("\n") else private_key + "\n")
        handle.close()
        os.chmod(handle.name, 0o600)
        self._key_path = Path(handle.name)
        return self._key_path

    def _open_stderr_sink(self) -> IO[bytes]:
        sink = tempfile.NamedTemporaryFile(
            mode="w+b",
            prefix="gravix-ssh-",
            suffix=".stderr",
            delete=False,
        )
        self._stderr_sink = sink
        self._stderr_path = Path(sink.name)
        return sink

    def _stderr_tail(self) -> str:
        sink = self._stderr_sink
        if sink is None:
            return ""
        try:
            sink.flush()
            sink.seek(0, os.SEEK_END)
            size = sink.tell()
            sink.seek(max(0, size - STDERR_TAIL_BYTES))
            return sink.read().decode("utf-8", errors="replace").strip()
        except OSError:
            logger.debug("Unable to read Gravix SSH stderr sink", exc_info=True)
            return ""

    def _failure_message(self, message: str) -> str:
        stderr = self._stderr_tail()
        if not stderr:
            return f"{message}\nssh stderr was empty"
        return f"{message}\nssh stderr (last {STDERR_TAIL_BYTES} bytes):\n{stderr}"

    def close(self) -> None:
        self._closing.set()
        proc = self._proc
        self._proc = None
        self._argv = None
        try:
            if proc is not None and proc.poll() is None:
                try:
                    proc.terminate()
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
        finally:
            self._close_stderr_sink()
            self._remove_key()

    def _close_stderr_sink(self) -> None:
        sink = self._stderr_sink
        self._stderr_sink = None
        if sink is not None:
            try:
                sink.close()
            except OSError:
                pass
        path = self._stderr_path
        self._stderr_path = None
        if path is not None:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass

    def _remove_key(self) -> None:
        path = self._key_path
        self._key_path = None
        if path is not None:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass
