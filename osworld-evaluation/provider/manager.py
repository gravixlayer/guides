"""Gravix implementation of OSWorld's ``VMManager``.

Gravix — like the public-cloud allocators this interface also supports — is a cloud-style allocator:
runtimes are created on demand and torn down at the end of an episode, so the
registry methods (``add_vm``/``delete_vm``/``occupy_vm``/…) are no-ops. The
only meaningful work is in ``get_vm_path``, which creates a runtime from the
configured OSWorld template or snapshot.

The returned ``path_to_vm`` is the Gravix runtime UUID; the provider uses it
as the subject of every subsequent SDK call.
"""
from __future__ import annotations

import contextlib
import logging
import signal
from typing import Any, Optional

from desktop_env.providers.base import VMManager
from desktop_env.providers.gravix import config
from desktop_env.providers.gravix.client import get_client
from desktop_env.providers.gravix.lifecycle import (
    SCREEN_METADATA_KEY,
    create_runtime,
    delete_runtime,
    resolve_source,
)

logger = logging.getLogger("desktopenv.providers.gravix.manager")
logger.setLevel(logging.INFO)


def _allocate_runtime(
    region: Optional[str],
    screen_size: tuple[int, int] = (1920, 1080),
) -> str:
    """Create a runtime and return its UUID.

    SIGINT/SIGTERM handlers kill a half-created runtime so Ctrl-C during the
    create call does not leak a paid resource. ``signal.signal`` only works on
    the main thread; off it we skip the hook rather than fail the allocation —
    workers rely on their own shutdown path plus the ``osworld.managed``
    metadata label for cleanup.
    """
    client = get_client(region)
    source = resolve_source()
    metadata = {
        **config.runtime_metadata(),
        SCREEN_METADATA_KEY: f"{screen_size[0]}x{screen_size[1]}",
    }
    runtime_id: Optional[str] = None
    prev_int = signal.getsignal(signal.SIGINT)
    prev_term = signal.getsignal(signal.SIGTERM)
    handlers_installed = False

    def _restore() -> None:
        if handlers_installed:
            with contextlib.suppress(ValueError):
                signal.signal(signal.SIGINT, prev_int)
                signal.signal(signal.SIGTERM, prev_term)

    def _handler(sig, _frame):
        if runtime_id is not None:
            name = "SIGINT" if sig == signal.SIGINT else "SIGTERM"
            logger.warning("%s received, killing Gravix runtime %s…", name, runtime_id)
            delete_runtime(client, runtime_id, raise_on_failure=False)
        _restore()
        if sig == signal.SIGINT:
            raise KeyboardInterrupt
        raise SystemExit(0)

    try:
        try:
            signal.signal(signal.SIGINT, _handler)
            signal.signal(signal.SIGTERM, _handler)
            handlers_installed = True
        except ValueError:
            logger.debug("not on the main thread; skipping SIGINT/SIGTERM cleanup handlers")

        logger.info("Creating Gravix runtime (source=%s)…", source)
        runtime_id = create_runtime(client, source, metadata=metadata)
        logger.info("Gravix runtime %s created.", runtime_id)
        return runtime_id
    except BaseException:
        if runtime_id is not None:
            logger.info("Killing Gravix runtime %s after error", runtime_id)
            delete_runtime(client, runtime_id, raise_on_failure=False)
        raise
    finally:
        _restore()


class GravixVMManager(VMManager):
    """Gravix has no persistent VM pool — everything is allocate-on-demand."""

    def __init__(self, **_kwargs: Any) -> None:
        self.initialize_registry()

    def initialize_registry(self, **_kwargs: Any) -> None:
        pass

    # DesktopEnv._revert_to_snapshot() calls these positionally, e.g.
    # delete_vm(vm_path, region) / occupy_vm(vm_path, pid, region).
    def add_vm(self, vm_path, region=None, **kwargs):
        pass

    def delete_vm(self, vm_path, region=None, **kwargs):
        pass

    def occupy_vm(self, vm_path, pid, region=None, **kwargs):
        pass

    def list_free_vms(self, **_kwargs):
        return []

    def check_and_clean(self, **_kwargs):
        pass

    def get_vm_path(
        self,
        os_type: str = "Ubuntu",
        region: Optional[str] = None,
        screen_size: tuple[int, int] = (1920, 1080),
        **kwargs: Any,
    ) -> str:
        """Allocate a Gravix runtime for one OSWorld episode.

        ``screen_size`` is stamped into runtime metadata and honoured at start
        time via a live RANDR resize — the desktop does not need to be rebuilt
        or recreated to change resolution.
        """
        if os_type and os_type.lower() not in {"ubuntu", "linux"}:
            raise ValueError(
                f"The Gravix provider supports Ubuntu/Linux guests only (got os_type={os_type!r})."
            )
        return _allocate_runtime(region, screen_size=screen_size)
