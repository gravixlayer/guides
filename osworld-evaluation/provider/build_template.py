"""Build the OSWorld Gravix template.

A Gravix runtime *is* the desktop — the template boots a GNOME session on a
virtual display and starts the OSWorld guest Flask server via systemd, so an
episode needs no per-boot install step. The system contract lives in
``osworld.Dockerfile`` (vendored beside this module):

  * a GNOME session on Xvfb :0 with the AT-SPI accessibility bus enabled for
    every toolkit (the ``/accessibility`` and task setup paths depend on it);
  * the OSWorld ``user`` account (uid 1000, password ``password``, passwordless
    sudo) — task configs hardcode ``/home/user`` paths and ``sudo -S`` — which
    also owns the desktop session: the AT-SPI tree lives on that user's
    session bus, matching the server unit's DBUS_SESSION_BUS_ADDRESS;
  * ``osworld_server.service`` — the exact unit name OSWorld's recording
    hot-update installer requires — running this checkout's
    ``desktop_env/server`` at ``/home/user/server`` on :5000;
  * Google Chrome plus a :9222→:1337 CDP relay, x11vnc + noVNC on :6080, and
    the rest of the task-side tooling (wmctrl/xdotool/xclip, ffmpeg, VLC …).

A docker build has no local context, so two things can't live in the
Dockerfile — this checkout's server tree and its pinned Python deps. The
build adds them as steps: ``copy_dir`` of ``desktop_env/server`` into
``/home/user/server``, then ``pip install -r`` on the *system* interpreter
(the unit's ExecStart is ``/usr/bin/python`` — the image's
``/workspace/.venv`` is a different Python).

Usage:

    export GRAVIXLAYER_API_KEY=gx_***
    # optional, self-hosted: export GRAVIXLAYER_BASE_URL=...
    python -m desktop_env.providers.gravix.build_template --name osworld

    export GRAVIX_OSWORLD_TEMPLATE=osworld
    python quickstart.py --provider_name gravix --headless True

Run it from anywhere — paths resolve relative to this file, not the working
directory.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from desktop_env.providers.gravix import config
from desktop_env.providers.gravix.client import get_client

GUEST_USER = "user"
GUEST_HOME = f"/home/{GUEST_USER}"
SERVER_DIR = f"{GUEST_HOME}/server"

_REPO_SERVER_DIR = Path(__file__).resolve().parents[2] / "server"
_DOCKERFILE_PATH = Path(__file__).with_name("osworld.Dockerfile")


def build(name: str, vcpu: int, memory_mb: int, disk_mb: int,
          timeout_secs: int, dockerfile: str | None = None) -> None:
    """Assemble the OSWorld template and run the build, waiting for completion."""
    try:
        from gravixlayer import TemplateBuilder
    except ImportError as exc:
        raise RuntimeError(
            f"The Gravix provider requires the `gravixlayer` SDK ({exc})."
        ) from exc

    client = get_client()
    builder = (
        TemplateBuilder(name, description="OSWorld desktop — GNOME + in-guest server + Chrome/CDP + noVNC")
        .dockerfile(Path(dockerfile or _DOCKERFILE_PATH).read_text())
        .vcpu(vcpu)
        .memory(memory_mb)
        .disk(disk_mb)
        # The docker build has no context — this checkout's server tree
        # ships as a step. `user` already exists (created in the image), so
        # the next step hands it the whole home tree.
        .copy_dir(str(_REPO_SERVER_DIR), SERVER_DIR)
        .run(f"chown -R {GUEST_USER}:{GUEST_USER} {GUEST_HOME}")
        # pynput's git-ref pin resolves through the legacy path — upgrade the
        # system interpreter's toolchain first. `--break-system-packages`
        # answers noble's PEP 668 EXTERNALLY-MANAGED marker and
        # `--ignore-installed` shadows debian-managed wheels that carry no
        # RECORD and cannot be uninstalled by pip.
        .run(
            "/usr/bin/python3 -m pip install --no-cache-dir --break-system-packages"
            " --ignore-installed -U pip setuptools wheel"
        )
        # Server deps on the *system* interpreter — the unit ExecStarts
        # /usr/bin/python, and TemplateBuilder.pip_install would target the
        # image's /workspace/.venv instead. `--ignore-installed` shadows
        # every debian-managed package rather than uninstalling it (those
        # carry no RECORD), covering blinker and any future collision.
        .run(
            f"/usr/bin/python3 -m pip install --no-cache-dir --break-system-packages"
            f" --ignore-installed -r {SERVER_DIR}/requirements.txt"
        )
        # Boot proof: the build's snapshot phase starts the image and runs
        # the ready check — port 5000 answering means Xvfb + session + the
        # OSWorld server all came up.
        .ready_cmd(
            TemplateBuilder.wait_for_port(config.SERVER_PORT),
            timeout_secs=timeout_secs,
        )
    )

    print(f"Building Gravix template {name!r} …")
    try:
        status = client.templates.build_and_wait(builder, timeout_secs=timeout_secs + 1800)
    except Exception as exc:
        raise SystemExit(f"Template build failed: {exc}") from exc
    state = getattr(status, "status", status)
    print(f"Template {name!r} build finished: {state}")
    print(f"export GRAVIX_OSWORLD_TEMPLATE={name}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Build the OSWorld Gravix template")
    parser.add_argument("--name", default="osworld", help="Template name (default: osworld)")
    parser.add_argument("--dockerfile", default=None,
                        help="Dockerfile path (default: the bundled osworld.Dockerfile)")
    parser.add_argument("--vcpu", type=int, default=4)
    parser.add_argument("--memory-mb", type=int, default=8192)
    parser.add_argument("--disk-mb", type=int, default=32768)
    parser.add_argument("--ready-timeout-secs", type=int, default=600)
    args = parser.parse_args()

    build(
        name=args.name,
        vcpu=args.vcpu,
        memory_mb=args.memory_mb,
        disk_mb=args.disk_mb,
        timeout_secs=args.ready_timeout_secs,
        dockerfile=args.dockerfile,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
