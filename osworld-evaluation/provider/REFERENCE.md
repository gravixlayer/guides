# Gravix Provider

Gravix runs OSWorld in a [Gravix](https://gravixlayer.ai) runtime with the
runtime itself acting as the desktop — no host KVM, no Docker qcow2 flow, no
per-boot provisioning. Install the SDK, set an API key and a template name,
then run OSWorld.

```bash
pip install gravixlayer
export GRAVIXLAYER_API_KEY=...
export GRAVIX_OSWORLD_TEMPLATE=osworld
python quickstart.py --provider_name gravix --headless True
```

## How it works

A Gravix runtime is a full Linux VM. The OSWorld template boots a GNOME
session on a virtual display plus the OSWorld guest server via systemd, and
the provider exposes the four OSWorld ports on loopback. Two transports
wire that up; `GRAVIX_TRANSPORT` picks one:

| Guest port            | Local port (default) | Used by                                   |
| --------------------- | -------------------- | ----------------------------------------- |
| 5000 (Flask server)   | 5000                 | `PythonController`, `SetupController`      |
| 1337 (Chrome CDP)     | 9222                 | Playwright `connect_over_cdp`, `/json/*`   |
| 6080 (noVNC web)      | 6080                 | human viewing                             |
| 8080 (VLC HTTP)       | 8080                 | VLC task configs                          |

### `ssh` transport (default)

A single `ssh -N -L` process using the key pair that `enable_ssh` mints per
runtime — raw TCP, so HTTP and WebSocket (CDP, noVNC) both pass
transparently, and Chrome sees a `localhost` `Host` header it accepts.
Local ports walk upward when taken, so parallel `--num_envs` works.

### `weburl` transport (`GRAVIX_TRANSPORT=weburl`)

No SSH at all. Each guest port is published as a private HTTPS service URL
through the runtime's service plane, and a per-port loopback reverse proxy
keeps the `127.0.0.1:<port>` contract the controllers already dial:

- `Host` is rewritten to the service subdomain and the per-service token is
  injected as a header; private services reject untokened requests.
- Plain HTTP rides pooled keep-alive HTTPS connections; WebSocket upgrades
  (CDP, noVNC) are spliced end-to-end.
- Chrome's `/json/*` replies carry `ws://` URLs — the proxy rewrites their
  authority back to loopback so Playwright connects transparently.
- Published services are revoked when the provider closes.

## Build the image

```bash
python -m desktop_env.providers.gravix.build_template --name osworld
```

This builds and verifies the template in one shot (`wait_for_port(5000)` is
the ready check — the build only succeeds if the desktop session and the
OSWorld server actually come up). The template ships:

- `user`/`password` (uid 1000, passwordless sudo), `~/server` =
  `desktop_env/server` from *this* checkout — always in sync with the
  controllers.
- `osworld_server.service` — the exact unit name the recording hot-update
  installer discovers; the server survives `systemctl restart` cycles.
- GNOME session on Xvfb :0 with the AT-SPI bus enabled for GTK, Qt, Firefox,
  Chromium and Electron windows.
- `google-chrome` + a guest-local CDP relay (`:9222` → `:1337`) matching the
  upstream VM's in-guest convention.
- x11vnc + websockify + noVNC, VLC, LibreOffice, wmctrl/xdotool/xclip,
  ffmpeg, socat.

## Snapshot workflow (first-class, not a stub)

`save_state` / `revert_to_snapshot` are real named Gravix snapshots:

- `env.reset(snapshot_name=...)` / `DesktopEnv(snapshot_name=...)` — restores
  create a *fresh* runtime from the named snapshot (create-then-delete, so a
  failed create never destroys the current desktop).
- `GRAVIX_SNAPSHOT_KIND=hot` captures memory **and** disk — a revert resumes
  the live desktop session itself; `cold` (default) captures disk only.
- `GRAVIX_OSWORLD_SNAPSHOT` names the restore base for `init_state`, taking
  precedence over `GRAVIX_OSWORLD_TEMPLATE`.

## Resolution

`--screen_size WxH` (or `SCREEN_WIDTH`/`SCREEN_HEIGHT`) is applied via a live
RANDR resize in `start_emulator` — the desktop does not need to be rebuilt or
recreated to change resolution, and `revert_to_snapshot` preserves the
episode's geometry. Gravix's native `desktop.resize` also works mid-episode.

## Environment variables

| Variable                       | Purpose                                            | Default                    |
| ------------------------------ | -------------------------------------------------- | -------------------------- |
| `GRAVIXLAYER_API_KEY`          | API key (required)                                 | —                          |
| `GRAVIX_OSWORLD_TEMPLATE`      | Template for episode runtimes                      | —                          |
| `GRAVIX_OSWORLD_SNAPSHOT`      | Snapshot used as `init_state` base                 | —                          |
| `GRAVIXLAYER_BASE_URL`         | API base (self-hosted deployments)                 | `api.gravixlayer.ai`       |
| `GRAVIXLAYER_CLOUD`/`_REGION`  | Placement                                          | `gravix` / `us-central-1`  |
| `GRAVIX_TRANSPORT`             | `ssh` (default) / `weburl` — see transports above  | `ssh`                      |
| `GRAVIX_WEBURL_SERVICE_TTL`    | weburl: seconds each service stays published       | 86400                      |
| `GRAVIX_SSH_HOST`/`_PORT`      | SSH gateway override                               | `ssh.gravixlayer.ai` / 22  |
| `GRAVIX_SSH_READY_TIMEOUT_SEC` | Tunnel-open retry budget after `enable_ssh`        | 120                        |
| `GRAVIX_LAUNCH_TIMEOUT_SEC`    | Runtime start wait                                 | 300                        |
| `GRAVIX_READY_TIMEOUT_SEC`     | :5000 readiness wait                               | 300                        |
| `GRAVIX_SNAPSHOT_TIMEOUT_SEC`  | Snapshot active wait                               | 600                        |
| `GRAVIX_SNAPSHOT_KIND`         | `cold` / `hot`                                     | `cold`                     |
| `GRAVIX_SKIP_READY_CHECK`      | Skip the readiness probe                           | off                        |
| `GRAVIX_ALLOW_DEFAULT_TEMPLATE`| Launch without an OSWorld template (smoke only)    | off                        |

## Smoke test

```bash
GRAVIXLAYER_API_KEY=... GRAVIX_OSWORLD_TEMPLATE=osworld \
    python -m desktop_env.providers.gravix.smoke_test
```

Covers allocate → start → `/platform` → `/screenshot` → `/accessibility` →
revert → restart → teardown, with a timing summary.

## Tier / scope notes

- **Linux guests only** (`os_type=Ubuntu`), like every cloud provider.
- `headless` is accepted but Gravix runtimes are always cloud desktops —
  humans watch over noVNC (`http://localhost:<vnc>/vnc.html`, printed at
  start) or the Gravix-native live view (`runtime.desktop.live_view`).
- Recording: the guest's own ffmpeg recorder runs under
  `osworld_server.service` and supports hot-update; Gravix's native
  `desktop.start_recording` plane is an alternative with MP4 + trajectory
  artifacts.
