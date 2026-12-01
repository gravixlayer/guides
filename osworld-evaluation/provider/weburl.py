"""Gravix service-web-URL transport for the OSWorld provider ports.

An alternative to `SshTunnel` selected with ``GRAVIX_TRANSPORT=weburl``: each
in-guest OSWorld service is published through the runtime services API
(``POST /v1/agents/runtime/{id}/services`` → ``https://<port>-<id>.service.
gravixlayer.ai``), and a loopback-only reverse proxy preserves the
``127.0.0.1:<port>`` contract the DesktopEnv controllers dial — identical
to the SSH path, no controller changes, no SSH.

Per accepted connection the proxy

  * rewrites ``Host`` to the service subdomain (the edge routes on it and
    rewrites it to the guest IP upstream — an IP literal Chrome DevTools
    accepts),
  * injects the per-service auth token (``X-Gravix-Web-Service-Token``),
  * forwards plain HTTP through a keep-alive connection pool so the
    controller's chatty request loops pay one TLS handshake, not one per
    request,
  * splices WebSocket upgrades verbatim (CDP and noVNC websockify),
  * on the CDP port rewrites ``webSocketDebuggerUrl``-style authorities in
    ``/json/*`` replies back to the loopback endpoint — the guest's
    upstream Host is an IP Chrome emits verbatim, and clients must keep
    dialing ``127.0.0.1``.

Services are private (``is_public=false``): the token rides a header the
edge strips before the guest sees it, so nothing unauthenticated is
reachable. ``close()`` stops the proxies and revokes the services; deleting
the runtime also unpublishes them server-side.
"""
from __future__ import annotations

import http.client
import logging
import queue
import re
import socket
import socketserver
import ssl
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import List, Optional
from urllib.parse import urlsplit

from desktop_env.providers.gravix import config
from desktop_env.providers.gravix.tunnel import (
    FileLock,
    GuestPorts,
    LocalPorts,
    _get_available_port,
    _get_lock_file,
)

logger = logging.getLogger("desktopenv.providers.gravix.weburl")
logger.setLevel(logging.INFO)

TunnelPorts = LocalPorts

LOCK_TIMEOUT = 15.0
UPSTREAM_TIMEOUT_SEC = 300.0
SPLICE_BUFFER = 1 << 16
CDP_BODY_CAP = 8 << 20

# CDP /json replies embed `ws://<upstream-authority>/devtools/...` (and the
# `?ws=<authority>/devtools/...` variant inside devtoolsFrontendUrl). Both
# must point back at this proxy's loopback port.
_WS_URL_AUTHORITY = re.compile(rb"wss?://[^/\"'\s]+(?=/devtools)")
_WS_PARAM_AUTHORITY = re.compile(rb"(?<=ws=)[^&\"'/]+(?=/devtools)")

# Hop-by-hop headers never forwarded in either direction (RFC 7230 §6.1).
_HOP_BY_HOP = frozenset(
    {
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailer",
        "upgrade",
    }
)

_TOKEN_HEADER = "X-Gravix-Web-Service-Token"


class _ConnPool:
    """Keep-alive pool of upstream HTTPS connections (one per borrow).

    ``http.client`` connections are not thread-safe under concurrent use, so
    callers borrow exclusively and either return a healthy connection or
    discard it. Stale-pool failures get exactly one retry on a fresh
    connection — a server may legitimately close an idle keep-alive socket
    between borrows; anything beyond that surfaces to the caller.
    """

    def __init__(self, host: str):
        self._host = host
        self._free: "queue.LifoQueue[http.client.HTTPSConnection]" = queue.LifoQueue()

    def borrow(self) -> http.client.HTTPSConnection:
        try:
            return self._free.get_nowait()
        except queue.Empty:
            return http.client.HTTPSConnection(
                self._host, 443, timeout=UPSTREAM_TIMEOUT_SEC
            )

    def release(self, conn: http.client.HTTPSConnection) -> None:
        self._free.put(conn)

    def drop(self, conn: http.client.HTTPSConnection) -> None:
        try:
            conn.close()
        except OSError:
            pass


class _ServiceHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, addr, upstream_host: str, token: str, rewrite_cdp: bool):
        super().__init__(addr, _ServiceHandler)
        self.upstream_host = upstream_host
        self.token = token
        self.rewrite_cdp = rewrite_cdp
        self.local_port = self.server_address[1]
        self.pool = _ConnPool(upstream_host)

    def server_bind(self):
        # HTTPServer.server_bind runs a reverse-DNS lookup (getfqdn) for a
        # server_name nothing here logs or uses — and the lookup can stall
        # for seconds on hosts with slow resolvers. Bind directly.
        socketserver.TCPServer.server_bind(self)
        self.server_name = self.server_address[0]
        self.server_port = self.server_address[1]


class _ServiceHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server: _ServiceHTTPServer

    # BaseHTTPRequestHandler logs every request to stderr — the harness owns
    # logging, so keep request noise out of it.
    def log_message(self, fmt, *args):  # noqa: D105
        logger.debug("%s %s", self.address_string(), fmt % args)

    # -- request handling ------------------------------------------------- #

    def _read_request_body(self) -> Optional[bytes]:
        """Body bytes for Content-Length or chunked requests; else None."""
        length = self.headers.get("Content-Length")
        if length is not None:
            try:
                remaining = int(length)
            except ValueError:
                return b""
            chunks: List[bytes] = []
            while remaining > 0:
                chunk = self.rfile.read(min(remaining, SPLICE_BUFFER))
                if not chunk:
                    break
                chunks.append(chunk)
                remaining -= len(chunk)
            return b"".join(chunks)
        if "chunked" in (self.headers.get("Transfer-Encoding") or "").lower():
            chunks = []
            while True:
                size_line = self.rfile.readline(8192).strip()
                try:
                    size = int(size_line.split(b";", 1)[0], 16)
                except ValueError:
                    break
                if size == 0:
                    # consume trailers up to the empty line
                    while self.rfile.readline(8192) not in (b"\r\n", b"\n", b""):
                        pass
                    break
                chunks.append(self.rfile.read(size))
                self.rfile.read(2)  # trailing CRLF
            return b"".join(chunks)
        return None

    def _upstream_headers(self) -> List[tuple]:
        # `content-length` / `transfer-encoding` are recomputed in
        # `_send_request` — forwarding the client's would emit a duplicate
        # Content-Length, which strict origin stacks reject (400).
        headers = [
            (k, v)
            for k, v in self.headers.items()
            if k.lower() not in _HOP_BY_HOP and k.lower() != "host"
            and k.lower() != _TOKEN_HEADER.lower()
            and k.lower() not in ("content-length", "transfer-encoding")
        ]
        headers.append(("Host", self.server.upstream_host))
        headers.append((_TOKEN_HEADER, self.server.token))
        headers.append(("Connection", "keep-alive"))
        return headers

    def _open_upstream(self) -> http.client.HTTPSConnection:
        return self.server.pool.borrow()

    def _send_request(
        self, conn: http.client.HTTPSConnection, body: Optional[bytes]
    ) -> http.client.HTTPResponse:
        conn.putrequest(
            self.command, self.path, skip_host=True, skip_accept_encoding=True
        )
        for k, v in self._upstream_headers():
            conn.putheader(k, v)
        if body is not None:
            conn.putheader("Content-Length", str(len(body)))
        elif self.headers.get("Content-Length") or self.headers.get("Transfer-Encoding"):
            conn.putheader("Content-Length", "0")
        conn.endheaders(body)
        return conn.getresponse()

    def _relay_response(
        self, conn: http.client.HTTPSConnection, resp: http.client.HTTPResponse
    ) -> None:
        """Stream the upstream response back, dechunking when needed."""
        is_cdp_json = self.server.rewrite_cdp and self.path.startswith("/json")
        length_hdr = resp.getheader("Content-Length")
        # Buffer only when a CDP rewrite may apply and the body is bounded;
        # everything else streams through verbatim.
        buffered: Optional[bytes] = None
        if is_cdp_json and (length_hdr is None or int(length_hdr) <= CDP_BODY_CAP):
            buffered = resp.read()

        if buffered is not None:
            buffered = self._rewrite_cdp(buffered)

        self.send_response_only(resp.status)
        out_headers: List[tuple] = []
        for k, v in resp.getheaders():
            lk = k.lower()
            if lk in _HOP_BY_HOP or lk in ("content-length", "transfer-encoding"):
                continue
            out_headers.append((k, v))
        if buffered is not None:
            out_headers.append(("Content-Length", str(len(buffered))))
        elif length_hdr is not None:
            out_headers.append(("Content-Length", length_hdr))
        else:
            out_headers.append(("Connection", "close"))
            self.close_connection = True
        for k, v in out_headers:
            self.send_header(k, v)
        self.end_headers()

        if buffered is not None:
            self.wfile.write(buffered)
        else:
            # Stream: fixed length, chunked (read() dechunks), or
            # close-delimited.
            remaining = int(length_hdr) if length_hdr else None
            while True:
                want = (
                    SPLICE_BUFFER if remaining is None else min(remaining, SPLICE_BUFFER)
                )
                if want == 0:
                    break
                chunk = resp.read(want)
                if not chunk:
                    break
                self.wfile.write(chunk)
                if remaining is not None:
                    remaining -= len(chunk)

        resp.close()
        if resp.will_close:
            self.server.pool.drop(conn)
        else:
            self.server.pool.release(conn)

    def _rewrite_cdp(self, body: bytes) -> bytes:
        """Point embedded DevTools websocket authorities back at this proxy."""
        authority = f"127.0.0.1:{self.server.local_port}".encode()
        body = _WS_URL_AUTHORITY.sub(b"ws://" + authority, body)
        return _WS_PARAM_AUTHORITY.sub(authority, body)

    # -- websocket splice --------------------------------------------------- #

    def _splice_websocket(self) -> None:
        host = self.server.upstream_host
        upstream = socket.create_connection((host, 443), timeout=30)
        tls = ssl.create_default_context().wrap_socket(
            upstream, server_hostname=host
        )
        try:
            head = [f"{self.command} {self.path} {self.request_version}\r\n"]
            for k, v in self.headers.items():
                lk = k.lower()
                if lk == "host" or lk == _TOKEN_HEADER.lower():
                    continue
                head.append(f"{k}: {v}\r\n")
            head.append(f"Host: {host}\r\n")
            head.append(f"{_TOKEN_HEADER}: {self.server.token}\r\n")
            head.append("\r\n")
            tls.sendall("".join(head).encode())

            # Relay the upgrade response head verbatim, then splice both ways.
            reply = bytearray()
            while b"\r\n\r\n" not in reply:
                block = tls.recv(SPLICE_BUFFER)
                if not block:
                    raise ConnectionError("upstream closed during WS handshake")
                reply.extend(block)
            self.connection.sendall(bytes(reply))
            self.close_connection = True
            self._splice(self.connection, tls)
        finally:
            try:
                tls.close()
            except OSError:
                pass

    @staticmethod
    def _pump(src: socket.socket, dst: socket.socket) -> None:
        """Copy src→dst until EOF; then propagate EOF as a write-shutdown."""
        try:
            while True:
                data = src.recv(SPLICE_BUFFER)
                if not data:
                    break
                dst.sendall(data)
        except OSError:
            pass
        finally:
            try:
                dst.shutdown(socket.SHUT_WR)
            except OSError:
                pass

    def _splice(self, client: socket.socket, upstream: ssl.SSLSocket) -> None:
        # One blocking pump per direction — no partial-send bookkeeping, no
        # select juggling. The handler thread pumps client→upstream; when the
        # client goes away the return path closes `tls`, which kills the
        # helper pump on its next op.
        threading.Thread(
            target=self._pump, args=(upstream, client), daemon=True
        ).start()
        self._pump(client, upstream)

    # -- verb dispatch ------------------------------------------------------ #

    def _handle(self) -> None:
        if (self.headers.get("Upgrade") or "").lower() == "websocket":
            try:
                self._splice_websocket()
            except Exception as e:  # noqa: BLE001 — surface any splice failure
                logger.debug("websocket splice to %s failed: %s", self.server.upstream_host, e)
                try:
                    self.send_error(502, "Bad Gateway")
                except OSError:
                    pass
            return

        body = self._read_request_body()
        conn = self._open_upstream()
        try:
            resp = self._send_request(conn, body)
        except (http.client.HTTPException, OSError) as first:
            # One fresh-connection resend: the borrowed socket may have been
            # closed by the peer while idle in the pool.
            self.server.pool.drop(conn)
            conn = self._open_upstream()
            try:
                resp = self._send_request(conn, body)
            except (http.client.HTTPException, OSError):
                logger.debug(
                    "upstream %s request failed after reconnect: %s",
                    self.server.upstream_host,
                    first,
                )
                self.server.pool.drop(conn)
                self.send_error(502, "Bad Gateway")
                return
        try:
            self._relay_response(conn, resp)
        except (http.client.HTTPException, OSError, BrokenPipeError) as e:
            self.server.pool.drop(conn)
            logger.debug(
                "upstream %s response relay failed: %s",
                self.server.upstream_host,
                e,
            )

    do_GET = _handle
    do_POST = _handle
    do_PUT = _handle
    do_DELETE = _handle
    do_PATCH = _handle
    do_HEAD = _handle
    do_OPTIONS = _handle


class WebUrlTunnel:
    """Owns the service publications + loopback proxies for one runtime.

    Same shape as `SshTunnel`: `allocate_and_open` binds the four local
    ports under the shared lock, publishes each guest port as a private
    service, and starts one proxy per service. `alive` is true while the
    proxies serve; `close()` stops them and revokes the publications.
    """

    def __init__(self) -> None:
        self._client = None
        self._runtime_id: Optional[str] = None
        self._servers: List[_ServiceHTTPServer] = []
        self._threads: List[threading.Thread] = []
        self._published: List[int] = []

    @property
    def alive(self) -> bool:
        return bool(self._servers) and all(t.is_alive() for t in self._threads)

    def open(
        self,
        client,
        runtime_id: str,
        guest_ports: GuestPorts,
        local_ports: LocalPorts,
    ) -> LocalPorts:
        self.close()
        self._client = client
        self._runtime_id = runtime_id
        try:
            endpoints = self._publish(local_ports, guest_ports)
            for local_port, (host, token, cdp) in endpoints:
                self._start_proxy(local_port, host, token, cdp)
        except Exception:
            self.close()
            raise
        logger.info(
            "Gravix web-url transport up: %s", list(zip(local_ports, guest_ports))
        )
        return local_ports

    def allocate_and_open(
        self,
        client,
        runtime_id: str,
        guest_ports: GuestPorts,
        *,
        preferred: LocalPorts,
    ) -> LocalPorts:
        """Allocate free loopback ports under the shared lock, then open."""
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
            return self.open(client, runtime_id, guest_ports, local)

    def _publish(
        self, local_ports: LocalPorts, guest_ports: GuestPorts
    ) -> List[tuple]:
        """Open a private web service per guest port → (host, token, is_cdp)."""
        out = []
        # CDP is identified by guest port — the rewrite applies only to the
        # service fronting Chrome DevTools.
        for local_port, guest_port, is_cdp in (
            (local_ports.server, guest_ports.server, False),
            (local_ports.chromium, guest_ports.chromium, True),
            (local_ports.vnc, guest_ports.vnc, False),
            (local_ports.vlc, guest_ports.vlc, False),
        ):
            svc = self._client.runtime.service.web_url(
                self._runtime_id,
                guest_port,
                expires_in_seconds=config.WEBURL_SERVICE_TTL,
                is_public=False,
                # Re-mint on every open: a retry after a partial open would
                # otherwise return the placeholder "" for the token.
                rotate_token=True,
            )
            host = urlsplit(svc.service_url).hostname
            if not host or not svc.token:
                raise RuntimeError(
                    f"services API returned no usable URL/token for guest port "
                    f"{guest_port} on runtime {self._runtime_id}"
                )
            self._published.append(guest_port)
            out.append((local_port, (host, svc.token, is_cdp)))
        return out

    def _start_proxy(
        self, local_port: int, upstream_host: str, token: str, rewrite_cdp: bool
    ) -> None:
        server = _ServiceHTTPServer(
            ("127.0.0.1", local_port), upstream_host, token, rewrite_cdp
        )
        thread = threading.Thread(
            target=server.serve_forever,
            name=f"gravix-weburl-{local_port}",
            daemon=True,
        )
        thread.start()
        self._servers.append(server)
        self._threads.append(thread)

    def close(self) -> None:
        servers, self._servers = self._servers, []
        self._threads = []
        for server in servers:
            try:
                server.shutdown()
            except OSError:
                pass
            try:
                server.server_close()
            except OSError:
                pass
        published, self._published = self._published, []
        if self._client is not None and self._runtime_id is not None:
            for guest_port in published:
                try:
                    self._client.runtime.service.revoke(self._runtime_id, guest_port)
                except Exception as e:  # noqa: BLE001 — best-effort unpublish
                    logger.debug(
                        "revoking service port %s on %s failed: %s",
                        guest_port,
                        self._runtime_id,
                        e,
                    )
        self._client = None
        self._runtime_id = None
