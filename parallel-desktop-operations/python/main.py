"""Parallel desktop operations — Python port.

Prepare once, fork mid-workflow, fan out — 9 orders across 3 forks,
no gaps, no duplicates.

One-key contract: GRAVIXLAYER_API_KEY is the only secret.

    pip install -r requirements.txt && python3 main.py
"""

import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

ORDERS = [
    {"order_id": "ORD-1001", "customer": "Acme Industrial", "sku": "SKU-2201", "quantity": "14"},
    {"order_id": "ORD-1002", "customer": "Acme Industrial", "sku": "SKU-2202", "quantity": "8"},
    {"order_id": "ORD-1003", "customer": "Baltic Retail", "sku": "SKU-2203", "quantity": "22"},
    {"order_id": "ORD-1004", "customer": "Baltic Retail", "sku": "SKU-2204", "quantity": "5"},
    {"order_id": "ORD-1005", "customer": "Cobalt Health", "sku": "SKU-2205", "quantity": "31"},
    {"order_id": "ORD-1006", "customer": "Cobalt Health", "sku": "SKU-2206", "quantity": "17"},
    {"order_id": "ORD-1007", "customer": "Delta Freight", "sku": "SKU-2207", "quantity": "9"},
    {"order_id": "ORD-1008", "customer": "Delta Freight", "sku": "SKU-2208", "quantity": "26"},
    {"order_id": "ORD-1009", "customer": "Delta Freight", "sku": "SKU-2209", "quantity": "11"},
]


def slices():
    return [ORDERS[0:3], ORDERS[3:6], ORDERS[6:9]]


def load_app():
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "order_app.py")) as fh:
        return fh.read()


def order_entry_actions(anchors, order):
    actions = []
    for field in ["order_id", "customer", "sku", "quantity"]:
        x, y = anchors[field]
        actions.append({"kind": "click", "x": x, "y": y})
        actions.append({"kind": "wait", "ms": 180})
        actions.append({"kind": "type", "key": {"text": order[field]}})
        actions.append({"kind": "wait", "ms": 120})
    sx, sy = anchors["save"]
    actions.append({"kind": "click", "x": sx, "y": sy})
    actions.append({"kind": "wait", "ms": 250})
    return actions


def verify_union(stores):
    all_entries = [e for s in stores for e in s]
    ids = sorted(e.get("order_id", "") for e in all_entries)
    expected = sorted(o["order_id"] for o in ORDERS)
    exact_ids = ids == expected
    truth = {o["order_id"]: o for o in ORDERS}
    mismatch = next((e for e in all_entries
                     if e.get("order_id") not in truth
                     or truth[e["order_id"]]["customer"] != e.get("customer")
                     or truth[e["order_id"]]["sku"] != e.get("sku")
                     or truth[e["order_id"]]["quantity"] != e.get("quantity")), None)
    exact = exact_ids and not mismatch and len(all_entries) == 9
    detail = (f"EXACT — 9/9 orders across {len(stores)} forks, no gaps, no duplicates"
              if exact else f"MISMATCH — {len(all_entries)} entries"
                            + (f", first bad: {mismatch['order_id']}" if mismatch else "")
                            + ("" if exact_ids else ", id-set wrong"))
    return exact, detail


def rid_of(obj):
    if hasattr(obj, "runtime_id"):
        return obj.runtime_id
    if isinstance(obj, dict):
        return obj.get("runtime_id") or obj.get("runtimeId")
    return getattr(obj, "runtimeId", None)


def main():
    if not os.environ.get("GRAVIXLAYER_API_KEY"):
        print("error: GRAVIXLAYER_API_KEY is not set — the one required secret.")
        sys.exit(1)

    from gravixlayer import GravixLayer
    gx = GravixLayer()
    started = time.time()
    desktop = gx.runtime.desktop

    def stdout_of(r):
        return (r.stdout if hasattr(r, "stdout") else r.get("stdout", "")) or ""

    print("parent machine — preparing the workflow exactly once…")
    cold_start = time.time()
    parent = gx.runtime.create(template="desktop-small")
    parent_id = rid_of(parent)
    child_ids = []

    def sh_on(rid, cmd, timeout=30):
        return gx.runtime.run_cmd(rid, "sh", args=["-c", cmd], timeout=timeout)

    try:
        desktop.enable(parent_id)
        time.sleep(8)

        sh_on(parent_id, "mkdir -p /tmp/forkdemo")
        gx.runtime.file.write(parent_id, "/tmp/forkdemo/app.py", load_app())
        sh_on(parent_id, "cd /tmp/forkdemo && XAUTHORITY=/var/lib/desktop/Xauthority DISPLAY=:0 nohup python3 app.py > app.log 2>&1 & sleep 4; echo up")

        parent_anchors = stdout_of(sh_on(parent_id, "cat /tmp/forkdemo/anchors.json")).strip()
        if not parent_anchors:
            raise RuntimeError("parent preparation incomplete — no anchors")

        # CONTROL: one order in the parent — same workload, never forked.
        anchors = json.loads(parent_anchors)
        desktop.act(parent_id, order_entry_actions(anchors, {
            "order_id": "ORD-CTRL", "customer": "Control Co", "sku": "SKU-C", "quantity": "1"
        }), settle_ms=400, timeout_ms=20000)
        time.sleep(0.6)
        ctrl = stdout_of(sh_on(parent_id, "cat /tmp/forkdemo/entries.jsonl 2>/dev/null")).strip()
        print(f"  control: parent entry landed {len([l for l in ctrl.splitlines() if l.strip()])} record(s)")
        sh_on(parent_id, "rm -f /tmp/forkdemo/entries.jsonl")

        cold_seconds = time.time() - cold_start
        print(f"prepared in {cold_seconds:.1f}s — app running, anchors discovered")
        print("forking mid-workflow ×3…")
        fork_start = time.time()
        response = gx.runtime.fork(parent_id, count=3)
        children_info = [c for c in (response.children if hasattr(response, "children") else response.get("children", []))
                         if rid_of(c)]
        if len(children_info) != 3:
            raise RuntimeError(f"fork produced {len(children_info)}/3 children")
        child_ids = [rid_of(c) for c in children_info]

        results = [None] * 3

        def work_fork(i, child_id):
            marker = stdout_of(sh_on(child_id, "cat /tmp/forkdemo/app_was_running 2>/dev/null")).strip()
            anchors_raw = stdout_of(sh_on(child_id, "cat /tmp/forkdemo/anchors.json 2>/dev/null")).strip()
            if marker != "yes" or not anchors_raw:
                raise RuntimeError(f"fork {i}: inheritance broken — marker={marker} anchors={bool(anchors_raw)}")
            ready_at = time.time()
            # geometry is machine-local — the forked app republishes continuously;
            # read fresh anchors after relayout
            time.sleep(1.5)
            fresh = stdout_of(sh_on(child_id, "cat /tmp/forkdemo/anchors.json 2>/dev/null")).strip()
            fork_anchors = json.loads(fresh or anchors_raw)
            # window activation — the forked window is present but unfocused;
            # click-to-focus would consume the first click
            wins = desktop.windows(child_id)
            win_list = wins.windows if hasattr(wins, "windows") else wins.get("windows", [])
            app_win = next((w for w in win_list
                            if "OrderEntry" in (w.title if hasattr(w, "title") else w.get("title", ""))), None)
            if app_win:
                wid = app_win.id if hasattr(app_win, "id") else app_win.get("id")
                desktop.window_op(child_id, wid, "focus")
                desktop.window_op(child_id, wid, "raise")
            time.sleep(0.4)

            for order in slices()[i]:
                try:
                    desktop.act(child_id, order_entry_actions(fork_anchors, order), settle_ms=1200, timeout_ms=30000)
                except Exception as err:
                    print(f"  fork {i}: act error on {order['order_id']}: {str(err)[:120]}")
                sofar = stdout_of(sh_on(child_id, "cat /tmp/forkdemo/entries.jsonl 2>/dev/null")).strip()
                print(f"  fork {i}: after {order['order_id']} — store has {len([l for l in sofar.splitlines() if l.strip()])} entries")

            fork_seconds = ready_at - fork_start
            log = stdout_of(sh_on(child_id, "cat /tmp/forkdemo/entries.jsonl 2>/dev/null")).strip()
            entries = [json.loads(l) for l in log.splitlines() if l.strip()]
            print(f"  fork {i}: inheritance verified, {len(entries)}/3 orders entered, fork-to-ready {fork_seconds:.1f}s")
            results[i] = {"entries": entries, "fork_seconds": fork_seconds}

        threads = [threading.Thread(target=work_fork, args=(i, cid)) for i, cid in enumerate(child_ids)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        if any(r is None for r in results):
            raise RuntimeError("at least one fork worker failed before producing results")

        stores = [r["entries"] for r in results]
        fork_seconds = max(r["fork_seconds"] for r in results)
        wall = time.time() - started
        exact, detail = verify_union(stores)
        print()
        print("\n".join([
            "parallel desktop operations — prepare once, fork mid-workflow, fan out",
            f"fork-to-ready: {fork_seconds:.1f}s · cold-start equivalent: {cold_seconds:.1f}s",
            f"correctness: {detail}",
            f"wall-clock: {wall:.1f}s",
        ]))
        sys.exit(0 if exact else 1)
    finally:
        for cid in child_ids:
            try:
                gx.runtime.kill(cid)
            except Exception:
                pass
        try:
            gx.runtime.kill(parent_id)
        except Exception:
            pass


if __name__ == "__main__":
    main()
