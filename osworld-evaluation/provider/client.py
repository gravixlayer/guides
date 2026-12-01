"""Thin wrapper around the gravixlayer Python SDK.

Centralises the SDK import (lazy, with an actionable error when missing) and
the routing environment (GRAVIXLAYER_API_KEY / GRAVIXLAYER_BASE_URL /
GRAVIXLAYER_CLOUD / GRAVIXLAYER_REGION). Everything else in this package
reaches the SDK through :func:`get_client`.
"""
from __future__ import annotations

from typing import Optional

from desktop_env.providers.gravix import config


def get_client(region: Optional[str] = None):
    """Return a configured ``gravixlayer.GravixLayer`` client.

    ``region`` is the DesktopEnv ``--region`` flag; it wins over
    ``GRAVIXLAYER_REGION`` when set. Credentials come from
    ``GRAVIXLAYER_API_KEY`` — the SDK also reads it from the environment
    itself, but we fail fast here so the error is actionable.
    """
    if not config.API_KEY:
        raise RuntimeError(
            "GRAVIXLAYER_API_KEY is not set. Export it before using "
            "--provider_name gravix (and GRAVIXLAYER_BASE_URL / "
            "GRAVIXLAYER_CLOUD / GRAVIXLAYER_REGION for non-default deployments)."
        )
    try:
        from gravixlayer import GravixLayer
    except ImportError as exc:
        raise RuntimeError(
            "The Gravix provider requires the `gravixlayer` SDK. Install it "
            f"with `pip install gravixlayer` (import error: {exc})."
        ) from exc

    kwargs = {"api_key": config.API_KEY}
    if config.BASE_URL:
        kwargs["base_url"] = config.BASE_URL
    if config.CLOUD:
        kwargs["cloud"] = config.CLOUD
    kwargs["region"] = region or config.REGION or "us-central-1"
    return GravixLayer(**kwargs)
