# Raja Supermarket local pilot

The checkout and configured GitHub remote had no implementation. This repository starts with a React/Vite staff portal, an Expo customer app, a Node 24 TypeScript API, and PostgreSQL. [Field ownership](OWNERSHIP.md) defines where operational changes are recorded.

## Run locally

Prerequisites are Node.js 24, npm, and PostgreSQL 18. Use an existing local PostgreSQL role with permission to create schema objects. Create a disposable database, then set `DATABASE_URL` in the API terminal. Substitute the port, role and password for your local server.

```powershell
createdb -h 127.0.0.1 -U postgres raja_pilot
npm.cmd ci
npm.cmd --prefix mobile ci
$env:DATABASE_URL = 'postgresql://postgres:LOCAL_PASSWORD@127.0.0.1:5432/raja_pilot'
npm.cmd run dev
```

The API applies `schema.sql` and seeds the first store state on startup. Further starts retain the existing store. In separate terminals, run the clients.

```powershell
npm.cmd run staff
npm.cmd --prefix mobile run start -- --web --port 8081
```

Open the staff portal at `http://127.0.0.1:5173` and the customer app at `http://localhost:8081`. To start Metro for a simulator, use `npm.cmd --prefix mobile run start`. The app targets loopback on iOS and the host alias `10.0.2.2` on the standard Android emulator. For emulator or physical device access, set `EXPO_PUBLIC_API_URL` in the Metro terminal and `BIND_HOST` in the API terminal to match the development network. Keep passwordless demo identities on an isolated network. The API refuses to start with `NODE_ENV=production`.

Local customers are `customer-a` and `customer-b`. Local staff are `manager`, `cashier`, `picker`, and `driver`. Sign in by role or employee ID. Staff access checks use the current active profile on each request. Fixtures and demo accounts use synthetic data.

## Walk through the pilot

1. In the customer app, add two rice packs and review the price. Choose a pickup slot and place the order. Open order details for the pickup code.
2. In the staff portal, sign in as manager or cashier. Confirm the order and assign the picker. The assigned picker can start picking and submit final quantities. For a shortage, submit one pack with a reason. The manager or cashier can review the final basket and issue a local sample or link a source invoice.
3. Open a cashier shift for cash tracking. Complete pickup using the customer's code and actual cash. The customer can open the existing invoice record on that order. On web, downloads are files. On native devices, the file is passed to the system share sheet.
4. For delivery, choose a supported postcode and a slot. Complete picking, link a manual invoice with an optional source PDF, assign the driver, and dispatch. The assigned driver can complete delivery with the amount actually collected or record a failed delivery. A cashier with an open shift acknowledges the driver cash. Compare order, invoice, collection and settlement amounts in Accounts.
5. If delivery cash is short, leave the exception open until a manager posts the recovery or excess cash correction with a reason and source reference. To return part of an order, record the line quantity, refund and optional inventory and billing references. Post missing outcomes when the source confirms them. The original invoice remains available.
6. In Stock, record a physical count, then approve or reject it as manager. Post the approved adjustment in the external application and record its reference here. A later stock import matches the reference and quantity. Only imported source stock changes reported on-hand. Invalid or failed imports preserve the prior valid feed and add a stale signal.
7. In Overview, filter by date and channel and open the invoice record. A linked invoice is attributed to online sales once. Unlinked counter invoices remain counter sales. Use Accounts for daily and transaction CSVs and Audit for actor/action/reference search and CSV.

The seeded schedule is next-day only, with slots at 10:00, 14:00 and 17:00 India time, an eight-order limit per mode and slot, and delivery PIN codes 600001 and 600002. The manager can configure hours, closures, slots, capacity, minimum basket, safety stock and freshness. Checkout claims stock and capacity atomically on order creation. A reviewed quote is valid for five minutes and creates no reservation. Staff verifies shelf availability during picking and must record a physical availability confirmation before confirming an order against stale stock. The stock calculation assumes each new snapshot includes completed orders up to its as-of timestamp. The feed must separately identify active reservations already deducted from reported on-hand.

Open the Settings or Stock import forms and copy the JSON arrays from [catalog](samples/catalog.json) or [stock](samples/stock.json). For billing, update the date in the [sample](samples/billing.json), and use the same `external` reference when linking an order to that record. An optional `orderId` links an imported sale to an existing online order. For stock movement rows, use `sku`, `kind`, `quantity` (signed units) and `reference`. Supply `movementKinds` to distinguish a supported empty list from unavailable data. The generic local invoice sample is a text document. A manually linked invoice without an attached source PDF exposes the billing reference and amount. An attached source PDF is served unchanged.

The local status transport stores events in the order timeline. A replacement requires an explicit customer decision before packing, including when it lowers the price. A pending replacement expires after 15 minutes and staff omits the unavailable item. Orders declaring dietary or allergen restrictions are ineligible for replacement in this fixed-pack pilot.

## Verification

```powershell
$env:TEST_DATABASE_URL = 'postgresql://postgres:LOCAL_PASSWORD@127.0.0.1:5432/raja_pilot'
npm.cmd test
npm.cmd run build
Push-Location mobile
.\node_modules\.bin\expo.cmd export --platform all
Pop-Location
```

The HTTP integration suite creates a disposable schema and drops it at the end. It checks flow completion, deduplicated sales, retry and concurrency behavior, partial returns, byte-for-byte source file downloads, audit immutability, data freshness, authorization, and stock/slot contention. Use the walk-through for staff browser acceptance and the smallest supported simulator viewport. The API tests use synthetic records and a real local PostgreSQL instance.

## Before live use

- Confirm the billing vendor’s supported export or API, invoice identity and reference scope, stock timing and reservation semantics, credit note and return capabilities, and how staff can retrieve original invoice documents. Test external order references, duplicate protection and invoice lookup after timeouts in the authorized vendor sandbox. No invoice sample or paper specification was supplied. Validate production print settings and layout against those materials once supplied.
- Confirm operational mappings for receipts, damage, expiry, actual counter cash, settlement batches, POS stock posting, and partial refunds. Identify who resolves unmatched, duplicated, and late records. Reconcile real stock snapshots and shift cash against sample vendor exports before enabling writes.
- Replace development sign-in with real identity and staff provisioning. Set production database privileges, document retention, backup and restore, and approved storage for invoice files. Complete browser and device acceptance, including a network interruption during handover and checkout.
- Weighted products require requested and picked quantities, an explicit unit and tolerance, estimated and final prices, customer consent outside tolerance or for an increase, and billing adjustments after issue. The pilot sells fixed-price packs.
- Prepaid payments require provider-confirmed payment events, unique event IDs, separate attempt state and idempotent retries, a late-payment exception queue, full/partial refund tracking and payment-to-invoice reconciliation. This pilot uses pay on pickup and cash on delivery.

## Results from this handover

- PostgreSQL HTTP integration tests: 7 passed. Verified pickup and delivery through the API with mock or manual invoice retrieval, cancellation racing pickup, failed delivery, the lost invoice response and idempotent retry, sales deduplication, stale stock, adjustment authorization, a recorded cash shortage correction, a partial return, source PDF access controls, and audit immutability.
- Staff Vite build passed, and the local development page returned HTTP 200. Expo exported Android, iOS, and web bundles. The production-mode startup check rejected demo authentication.
- The in-app browser failed during initialization. Interactive staff and customer workflows, the smallest viewport, device file sharing, and browser behavior under a connection interruption remain unverified.
- npm reported 13 advisories in the mobile dependency tree, including two high-severity advisories. Review the dependency paths and fix applicable advisories before live distribution.

Managers can publish or replace a customer-facing product photo under **Product photos** in the staff sidebar. Choose a product and upload a JPEG, PNG or WebP of at most 675 KB. Return to **Shop** or reload the customer app to fetch the updated catalog.
