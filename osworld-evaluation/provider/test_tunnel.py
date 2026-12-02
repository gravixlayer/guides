"""Unit tests for ``SshTunnel`` process supervision — no live runtime needed.

A fake ``ssh`` binary (a small Python stub on PATH) binds the forwarded
loopback ports like the real ``-L`` listener, dies once on its first
invocation, and stays up on respawns. The suite covers the supervisor's
two contracts: a mid-episode process death is respawned, and ``close()``
ends supervision without a leak.
"""
from __future__ import annotations

import os
import stat
import sys
import tempfile
import textwrap
import time
import unittest
from pathlib import Path
from unittest import mock

import desktop_env.providers.gravix.tunnel as tunnel_mod
from desktop_env.providers.gravix.tunnel import (
    GuestPorts,
    LocalPorts,
    SshTunnel,
)

FAKE_SSH = textwrap.dedent(
    """\
    #!%(python)s
    import os, socket, sys, time

    count_file = os.environ["FAKE_SSH_COUNT"]
    try:
        n = int(open(count_file).read().strip() or "0")
    except OSError:
        n = 0
    with open(count_file, "w") as f:
        f.write(str(n + 1))

    socks = []
    i = 0
    while i < len(sys.argv):
        if sys.argv[i] == "-L":
            local_port = int(sys.argv[i + 1].split(":")[1])
            s = socket.socket()
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind(("127.0.0.1", local_port))
            s.listen(1)
            socks.append(s)
        i += 1

    # Invocation 0 simulates a mid-episode gateway drop: it accepts the
    # forwards, then dies. Respawns stay up so the episode can recover.
    time.sleep(0.5 if n == 0 else 3600)
    """
)


class SshTunnelSupervisionTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        tmp = Path(self._tmp.name)
        self.count_file = tmp / "ssh-count"
        self.bin_dir = tmp / "bin"
        self.bin_dir.mkdir()
        fake = self.bin_dir / "ssh"
        fake.write_text(FAKE_SSH % {"python": sys.executable})
        fake.chmod(fake.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        self._path = mock.patch.dict(
            os.environ,
            {
                "PATH": f"{self.bin_dir}{os.pathsep}{os.environ['PATH']}",
                "FAKE_SSH_COUNT": str(self.count_file),
            },
        )
        self._path.start()
        self._backoff = mock.patch.object(tunnel_mod, "TUNNEL_RESPAWN_BACKOFF_SEC", 0.05)
        self._backoff.start()
        self.tunnel = SshTunnel()

    def tearDown(self) -> None:
        self.tunnel.close()
        self._backoff.stop()
        self._path.stop()
        self._tmp.cleanup()

    def _spawn_count(self) -> int:
        try:
            return int(self.count_file.read_text().strip() or "0")
        except OSError:
            return 0

    def _wait_for_count(self, wanted: int, timeout: float = 10.0) -> int:
        deadline = time.monotonic() + timeout
        while self._spawn_count() < wanted and time.monotonic() < deadline:
            time.sleep(0.05)
        return self._spawn_count()

    def _open(self) -> LocalPorts:
        return self.tunnel.allocate_and_open(
            "not-a-real-key",
            "user",
            GuestPorts(server=5000, chromium=1337, vnc=6080, vlc=8080),
            preferred=LocalPorts(server=0, chromium=0, vnc=0, vlc=0),
            host="gateway.invalid",
            port=22,
        )

    def test_process_death_is_respawned(self) -> None:
        ports = self._open()
        self.assertTrue(self.tunnel.alive)
        self.assertEqual(self._spawn_count(), 1)
        # The first fake ssh dies ~0.5s in; supervision must respawn it.
        self.assertGreaterEqual(self._wait_for_count(2), 2)
        deadline = time.monotonic() + 5
        while not self.tunnel.alive and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertTrue(self.tunnel.alive)
        # The respawned listener actually rebinds the same local ports.
        import socket

        with socket.create_connection(("127.0.0.1", ports.server), timeout=2):
            pass

    def test_close_stops_supervision(self) -> None:
        self._open()
        self.assertGreaterEqual(self._wait_for_count(2), 2)
        self.tunnel.close()
        self.assertFalse(self.tunnel.alive)
        settled = self._spawn_count()
        time.sleep(0.5)
        self.assertEqual(self._spawn_count(), settled)

    def test_reopen_replaces_supervision(self) -> None:
        self._open()
        self.assertGreaterEqual(self._wait_for_count(2), 2)
        # A second open() (the snapshot-revert path) must leave exactly one
        # supervised process: the stale supervisor exits, the new one owns
        # the next respawn.
        ports = self._open()
        self.assertTrue(self.tunnel.alive)
        self.tunnel.close()
        self.assertFalse(self.tunnel.alive)
        import socket

        for port in ports:
            with self.assertRaises(OSError):
                socket.create_connection(("127.0.0.1", port), timeout=0.5)


if __name__ == "__main__":
    unittest.main()
