import csv, json, sys
from decimal import Decimal

# ledger reconciliation — runs per-client inside that client's own sandbox.
# regulated shape: the analysis code never leaves the sandbox, the data never
# shares a machine with another client, and results are exact.

def analyze(path):
    with open(path) as f:
        rows = list(csv.DictReader(f))
    total_in = sum(Decimal(r["amount"]) for r in rows if Decimal(r["amount"]) > 0)
    total_out = sum(-Decimal(r["amount"]) for r in rows if Decimal(r["amount"]) < 0)
    # the reconciliation check: ledger closes when debits match the account feed
    closing = Decimal(rows[-1]["balance"])
    opening = Decimal(rows[0]["balance"]) - Decimal(rows[0]["amount"])
    computed = opening + total_in - total_out
    return {
        "rows": len(rows),
        "total_in": str(total_in),
        "total_out": str(total_out),
        "closing_balance": str(closing),
        "reconciles": computed == closing,
    }

print(json.dumps(analyze(sys.argv[1])))
