"""Tests for parallel desktop operations — the union across forks is exact."""

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import ORDERS, slices, order_entry_actions, verify_union


def test_slices_partition_without_overlap():
    parts = slices()
    assert len(parts) == 3
    flat = [o["order_id"] for s in parts for o in s]
    assert sorted(flat) == sorted(o["order_id"] for o in ORDERS)
    assert len(set(flat)) == 9  # no duplicates in the partition itself


def test_verify_exact_union():
    stores = [[dict(o) for o in s] for s in slices()]
    exact, detail = verify_union(stores)
    assert exact, detail


def test_verify_rejects_gap():
    stores = [[dict(o) for o in s] for s in slices()]
    stores[1] = stores[1][:2]  # fork 1 dropped its last order
    exact, detail = verify_union(stores)
    assert not exact


def test_verify_rejects_duplicate():
    stores = [[dict(o) for o in s] for s in slices()]
    stores[0].append(dict(stores[0][0]))  # duplicated entry in fork 0
    exact, detail = verify_union(stores)
    assert not exact


def test_verify_rejects_field_corruption():
    stores = [[dict(o) for o in s] for s in slices()]
    stores[2][0]["quantity"] = "999"
    exact, detail = verify_union(stores)
    assert not exact


def test_entry_actions_cover_all_fields():
    anchors = {f: [10, 10] for f in ["order_id", "customer", "sku", "quantity"]}
    anchors["save"] = [99, 99]
    actions = order_entry_actions(anchors, dict(ORDERS[0]))
    types = [a for a in actions if a["kind"] == "type"]
    assert len(types) == 4
