"""Vendor invoice collection — Python port.

Every invoice, every portal, exact totals — real PDF downloads verified
byte-content by byte-content.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PORTAL_PORT = 19000

VENDORS = [
    {"id": "paperworks", "password": "ap-pass-1", "invoices": [["INV-PW-1041", 312.40], ["INV-PW-1042", 88.15]]},
    {"id": "fleetpro", "password": "ap-pass-2", "invoices": [["INV-FP-2210", 1450.00]]},
    {"id": "officenow", "password": "ap-pass-3", "invoices": [["INV-ON-556", 204.99], ["INV-ON-557", 67.50], ["INV-ON-558", 120.00]]},
]

EXPECTED = {"invoice_count": 6, "total": 2243.04}

EXTRACTOR = "\n".join([
    "import sys, re",
    "data = open(sys.argv[1], 'rb').read().decode('latin-1')",
    "inv = re.search(r'INVOICE (INV-[A-Z]+-\\d+)', data)",
    "tot = re.search(r'TOTAL: \\$(\\d+\\.\\d+)', data)",
    "print('%s|%s' % (inv.group(1) if inv else 'NOINV', tot.group(1) if tot else 'NOTOT'))",
])


def css(value):
    return {"by": "css", "value": value}


def load_portal():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "portal.py")) as fh:
        return fh.read()


def unwrap(r):
    if isinstance(r, dict):
        v = r.get("value")
        return v if v is not None else r
    return r


def wait_for(machine, browser_id, expr, pred, timeout_ms, label):
    deadline = time.time() + timeout_ms / 1000
    last = None
    last_error = None
    while time.time() < deadline:
        try:
            last = unwrap(machine.browser.evaluate(browser_id, expr))
            if pred(last):
                return
        except Exception as exc:
            last_error = exc
        time.sleep(0.5)
    detail = f"last: {str(last)[:120]}"
    if last_error is not None:
        detail += f", last error: {str(last_error)[:120]}"
    raise RuntimeError(f"{label}: never observed expected state ({detail})")


def collect_vendor(machine, vendor):
    """One vendor end-to-end: sign in, walk billing, download every invoice PDF."""
    opened = machine.browser.open(headless=True)
    browser_id = opened["browser_id"] if isinstance(opened, dict) else opened.browser_id
    collected = []

    def stdout_of(r):
        return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""

    try:
        base = f"http://127.0.0.1:{PORTAL_PORT}/{vendor['id']}"
        machine.browser.navigate(browser_id, f"{base}/login")
        wait_for(machine, browser_id, "!!document.querySelector('#user')", lambda v: v is True, 10000, "login render")
        machine.browser.fill(browser_id, css("#user"), text="ap@example.com")
        machine.browser.fill(browser_id, css("#password"), text=vendor["password"])
        wait_for(machine, browser_id, "document.querySelector('#password').value",
                 lambda v: v == vendor["password"], 5000, "fill settling")
        machine.browser.click(browser_id, css("#signin"))
        wait_for(machine, browser_id, "document.querySelectorAll('a.inv').length",
                 lambda v: v == len(vendor["invoices"]), 10000, "billing history render")

        machine.file.write("/workspace/extract.py", EXTRACTOR)

        for inv_id, _expected_total in vendor["invoices"]:
            machine.browser.navigate(browser_id, f"{base}/invoice/{inv_id}")
            wait_for(machine, browser_id, "!!document.getElementById('download')", lambda v: v is True, 10000, "invoice page")
            # the proven download pattern: click first, then await the named download
            machine.browser.click(browser_id, css("#download"))
            dl = machine.browser.downloads(browser_id, wait_name=f"{inv_id}.pdf", timeout_ms=30000)
            entries = dl if isinstance(dl, list) else (dl.get("downloads", [dl]) if isinstance(dl, dict) else [dl])
            entry = next((e for e in entries
                          if inv_id in str((e.get("name") or e.get("filename") or "") if isinstance(e, dict) else getattr(e, "name", ""))), None)
            if entry is None:
                entry = entries[-1]
            if isinstance(entry, dict):
                nbytes = int(entry.get("bytes") or entry.get("size") or 0)
                path = entry.get("path") or ""
            else:
                nbytes = int(getattr(entry, "bytes", 0) or getattr(entry, "size", 0) or 0)
                path = getattr(entry, "path", "") or ""
            extracted = machine.run_cmd("python3", args=["/workspace/extract.py", path], timeout=15)
            parts = stdout_of(extracted).strip().split("|")
            found_inv, total_str = parts[0], parts[1] if len(parts) > 1 else "NOTOT"
            if found_inv != inv_id:
                raise RuntimeError(f"download integrity: expected {inv_id} but PDF carries {found_inv} — wrong file")
            collected.append({"vendor": vendor["id"], "invoice_id": inv_id, "bytes": nbytes, "total": float(total_str)})
        return collected
    finally:
        try:
            machine.browser.close(browser_id)
        except Exception:
            pass


def verdict(collected):
    total = sum(c["total"] for c in collected)
    correct = len(collected) == EXPECTED["invoice_count"] and abs(total - EXPECTED["total"]) < 0.01
    return correct, total


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()

    print("one machine — three vendor portal fixtures, one browser…")
    machine = gx.runtime.create(template="browser-small")
    try:
        machine.file.write("/workspace/portal.py", load_portal())
        machine.run_cmd("sh", args=["-c", "nohup python3 /workspace/portal.py >/workspace/portal.log 2>&1 &"], timeout=15)
        ready = machine.run_cmd("curl", args=[
            "-sf", "--retry", "20", "--retry-delay", "1", "--retry-connrefused",
            "-o", "/dev/null", f"http://127.0.0.1:{PORTAL_PORT}/paperworks/login"], timeout=60)
        if not (ready.success if hasattr(ready, "success") else ready.get("success")):
            raise RuntimeError("portal fixture never became ready")

        collected = []
        print("collecting month-end invoices across vendors…")
        for vendor in VENDORS:
            batch = collect_vendor(machine, vendor)
            collected.extend(batch)
            print(f"  {vendor['id']}: {len(batch)} invoices")

        correct, total = verdict(collected)
        wall = time.time() - started
        print()
        lines = [
            "vendor invoice collection — every invoice, every portal, exact totals",
            f"invoices collected: {len(collected)} — all as real PDF downloads",
        ]
        for c in collected:
            lines.append(f"  {c['invoice_id']}: ${c['total']:.2f} ({c['bytes']} bytes)")
        lines.append(f"month-end total: ${total:.2f} — expected ${EXPECTED['total']:.2f}")
        lines.append(f"correctness vs fixture truth: {'EXACT MATCH' if correct else 'MISMATCH'}")
        lines.append(f"wall-clock: {wall:.1f}s")
        print("\n".join(lines))
        sys.exit(0 if correct else 1)
    finally:
        try:
            machine.kill()
        except Exception:
            pass


if __name__ == "__main__":
    main()
