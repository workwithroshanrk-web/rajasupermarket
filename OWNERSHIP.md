# Field ownership

| Fields | Authority | Pilot write path |
| --- | --- | --- |
| SKU mapping, published pack prices, slot limits, order snapshots, assignments and reservations | Ordering portal | PostgreSQL transaction |
| Official invoice identity, lines, adjustments and counter sales | Billing software | Manual source references, original PDF attachment and imports. Demo issuance produces a marked local sample with its own identity. |
| Reported stock and upstream receiving, damage and expiry movements | Inventory source | Replace snapshot only after a valid import. Record physical counts, approvals and posting references locally. |
| Cash collected, handovers, shift counts and corrections | Staff observations | Append entries with actor, reason and references. |
| Settled funds | External settlement evidence | Staff records confirmed amount and reference. |
| Staff access and operational audit | Ordering portal | Staff activation and roles only via manager. Audit is appended with the business transaction. |

All currency is INR in integer paise. Stock imports identify reservations already deducted by the source. Online available-to-sell subtracts the remaining local commitments, including fulfilled orders after the snapshot boundary, and then applies the configured safety buffer. Staff verifies physical availability during picking. Mock records and uploaded evidence require local trusted operators.

The one-store database serializes mutations on one locked store row. Changes and their audit records commit together. The database trigger rejects updates, deletes and truncates on audit history. Invoice corrections, returns, payment settlements and stock posting references are separate from the recorded invoice amount and source document.
