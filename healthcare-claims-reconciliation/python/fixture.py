"""The reconciliation truth the fixture was built with — output is verified
against this, never against itself. "Meridian Health Plan" is fictional; all
claims, members, and amounts are synthetic."""

PORTAL_PORT = 13000

EXPECTED = {
    "finalized_claims": ["CLM-1001", "CLM-1002", "CLM-1003", "CLM-1005"],
    "in_review": ["CLM-1004", "CLM-1006"],
    "paid_total": 1648.49,  # 1240.00 + 318.50 + 89.99
    "denied": ["CLM-1003"],
}
