# TRM Trade Invoice Automation 2.0

A local full-page web application delivered as a Chrome extension, so the dashboard can interact with your existing authenticated travelresourcemanager.com purchase-order tab. The dashboard also works as an offline HTML website for calculations, matching and audit export.

**No external backend, no API keys, no remote upload.** Optional TRM credentials are stored locally only after you enter and encrypt them with a vault passphrase. Your spreadsheet, bank descriptions and TRM closing records remain in the browser during your working session. Activity history stores the supplier, reference, total, status and local time of submission attempts in the extension. Downloaded audit CSV files are sensitive accounting records; store them securely.

## Version 2.0: SPMS connection and editable credential vault

See the integrated project INSTALLATION.md for the exact pairing and SPMS workflow. Credentials are optional; they are never prefilled in project source, never sent to SPMS, and never included in an audit export.

## Version 1.1 connection update

This version uses the SPMS burgundy / charcoal / ivory theme.
It detects any TRM page (including a login page), automatically refreshes the tab list on navigation, and checks the bridge with a read-only handshake. If the purchase-order page was open before installing the extension, Chrome can attach the packaged bridge automatically. Click Connect to TRM to open the required page in the same Chrome profile. The connection panel shows the actual observed status.

**Updating an installed copy:** replace its existing extracted files with the contents of this folder (keep the original folder and installed extension), then click Reload for that extension in Chrome's extensions page. Close old dashboard tabs and relaunch via its toolbar icon. If Chrome asks for the new scripting/site-access permission, check that it is scoped to the two TRM hostnames before accepting. Do not delete or clear the extension's attempt history. If instead you install as a separate extension, its local history is separate.

## Install on Windows / Chrome

1. Extract the ZIP to a folder on your PC.
2. Open Chrome and navigate to `chrome://extensions`.
3. Enable Developer mode, click **Load unpacked**, and choose the extracted **TRM-Trade-Invoice-Automation** folder containing `manifest.json`.
4. Pin **TRM Trade Invoice Automation** from Chrome's Extensions menu and click its icon. The dashboard opens in a new browser tab.
5. Click **Open TRM**, sign in directly on the real TRM site, and navigate to Purchase Order. Reload a purchase-order tab that was open before extension installation.
6. Enter the payment heading, exact supplier name, currency, post date and bank statement description(s), then import the payment chunk.

If you only want to use the calculator, open index.html directly in Chrome. You can import, calculate, paste available closings and export an audit CSV, but the live TRM buttons require the extension.

## Payment sheet formats

Upload .xlsx (not .xls or password-protected files), CSV or TSV, or copy the payment heading, column headers and rows directly from Excel and paste them into the dashboard. A workbook with multiple worksheets and repeated payment headers allows you to choose the worksheet and payment chunk.

Supported sheet headers include:
- FOLDER or PROFILE # (also FOLDER NUMBER and related aliases)
- TOTAL COST or TOTAL AMOUNT or AMOUNT
- SUPPLIER INV. (optional)
- PMT. FOR / SERVICE (optional)
- REMARKS (optional)
- GBP (optional, comparison only)
- CURRENCY (optional)

A heading such as Hijaz Way Transport Pmt 12 becomes the invoice reference. The supplier must be the exact supplier name in TRM. Enter a branch if needed; otherwise the app operates on the supplier's displayed purchase list.

Folder references such as TL123456 can normalize to 123456, matching the numeric TRM folder identifiers shown in the screenshots. This is an explicit toggle.

Multiple entries for one folder are summed, not deduplicated. Potential repeated rows are flagged for review. A non-Closed remark is also flagged; do not confirm it unless the row genuinely belongs to the payment.

### GBP payments
Invoice targets equal the sheet's GBP amounts. Bank principal must equal the payment sheet total.
A separately posted GBP charge is recorded for audit but kept outside the trade invoice (the user's instructions specified inclusive charges for foreign-currency conversion).

### Foreign-currency payments
Enter the actual GBP principal debited from the bank and any separately posted GBP bank charge, with the corresponding statement description lines. If the payment debit already includes the charge, enter zero in separate charges to avoid double counting.

Total bank debit = principal debit + separate charges.

Folder target GBP = (folder's original-currency amount / total original-currency amount) × total bank debit.

The application calculates in integer pennies, allocating leftover pennies using the largest-remainder method, then allocates each folder total among its original rows. Both the folder and line allocations sum exactly to the invoice total. The optional sheet GBP column is retained for comparison; it is not used as the target when the actual foreign-currency bank conversion differs. This design follows the requirement to use the actual bank debit including fees.

Currency-formatted Excel values can be stored as plain numbers internally, so always verify the selected currency. The app can extract a single clearly labeled GBP amount or a final tab-separated amount from each statement line; otherwise enter the amount explicitly. Check the extracted values before calculating. This version uses two-decimal currencies/amounts; amounts with more decimals are rejected, except for representation-level floating point noise in Excel.

## Matching and posting

1. Click **Calculate GBP targets**.
2. On the real TRM purchase-order page, choose the supplier and optional branch, then **Fetch Purchases**. The dashboard's **Fetch supplier** button attempts this for a recognizable supplier select control; if the control is custom or not verifiable, do it manually.
3. Clear the Highlight Folder field and remove unrelated selection. It may auto-select every closing, which is not safe for exact matching.
4. Refresh TRM tabs in the dashboard and select the fetched purchase-order tab. Click **Scan & match**. The extension reads the displayed selectable rows and the AMOUNT column, not the PAYABLE column, in the matching folder.
5. For each folder the matcher searches whole closing combinations including negative refund entries. Unique exact combinations are selected automatically in the dashboard. If two or more are possible, visually review the candidates (two possible combinations are offered; you may also check rows manually). No-match and complex cases remain blocked until the manually chosen eligible closing rows sum exactly to the folder's target.
6. Click **Prepare in TRM**. The adapter verifies the supplier, displayed purchases, branch (if supplied), selected rows, invoice total, reference and date before enabling posting. It does not override an unexpected TRM total. It blocks unrelated preselected rows and obvious pagination/hidden checks. If the page layout is different, it stops instead of guessing.
7. Review the actual prepared page. Click **Create trade invoice** in the dashboard, confirm supplier, date, reference, closing count and total in the dialog. This clicks the real TRM Create Trade Invoice button once. If TRM opens another confirmation or returns a result, inspect it yourself. No automatic repeat and no automatic follow-up modal click.
8. Confirm the resulting invoice number/status in TRM. Download the audit CSV before clearing the payment or closing the dashboard.

A submission attempt is marked locally before the click, including attempts with unknown outcomes. This is a browser-profile safety check, not a server-wide uniqueness guarantee. A separate profile or manually clearing the extension's local storage can bypass it. Do not clear it to retry without independently verifying that TRM did not create the invoice.

**Important:** the purchase-order screenshots do not show a payment-description / bank reconciliation field. The app stores statement descriptions in the exported audit record; it does not automatically reconcile the bank payment or submit the descriptions into an unknown TRM form. It generates only the purchase-order trade invoice workflow shown. If the actual TRM closing sum does not match the bank-based target, it will not force a mismatch, alter existing closings, add arbitrary fees, or create invoices with approximate values. Resolve discrepancies in TRM first.

## Verification and limitations

- 26 automated tests passed, covering calculation/matching, connection, draft handoff and encrypted credential vault using `node --test tests/engine.test.js`.
- All JavaScript files passed syntax checks.
- The public TRM sign-in page was reached, but no authenticated DOM verification or real invoice posting was performed. The integration is based on the screenshots and conservative DOM detection. First use must be a controlled test against a real payment; use Prepare and visually verify all values and checked rows before clicking Create.
- The local headless browser smoke test is included; the environment did not have a working Chromium executable, so it could not be run here. The UI and .xlsx browser reader require a modern Chrome runtime.
- The app limits exact search to 120 candidate closings per folder and 150,000 intermediate sums; larger cases can be resolved by manual exact selection. It does not automatically navigate paginated lists or infer missing rows.
- The app assumes one payment currency per chunk, positive supplier payment rows, and a positive GBP bank debit. Negative TRM closing rows (credits/refunds) are supported.

## Files
- index.html, style.css, app.js: dashboard
- engine.js: parsing, folder aggregation, penny allocation, exact signed subset-sum matcher
- xlsx-reader.js: local XLSX reader using browser XML and ZIP decompression APIs
- trm-bridge.js: authenticated page DOM integration
- manifest.json, background.js: Chrome extension configuration
- tests/: engine and dashboard tests
