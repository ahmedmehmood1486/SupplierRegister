# SPMS + TRM Trade Invoice Automation — 2.0

This package integrates the trade invoice automation with the supplied Supplier Register website. It contains two components:

- **website/**: updated existing SPMS site. Upload the CONTENTS of this directory to your existing site hosting/repository, preserving directory structure. It uses the supplied Supabase config and login architecture.
- **original-documents/**: the unreferenced payment PDF from the supplied archive, preserved separately. Do not deploy it to your public website.
- **chrome-extension/**: updated TRM companion. Install it on the same Chrome profile as SPMS and TRM. Do not upload the companion's files as public site files.

No database migration or Supabase Edge Function change is needed for this integration. Existing payment requests and Daily Supplier Sheet data remain untouched.

## 1. Update the website

1. Back up your existing Supplier Register website.
2. Replace website files with the contents of the website directory, keeping the same URL and existing hosting setup. Existing application files (including the originally supplied config and function) are retained. The unrelated, unreferenced payment PDF was moved to original-documents to avoid accidentally deploying a payment record publicly.
3. Reload SPMS and sign in as usual. The sidebar now has **Trade Invoices**, and each **Paid** payment request has a **Request Trade Invoice** button.
4. If testing locally, serve the website directory with a local HTTP server on localhost (do not double-click index.html). Production must use HTTPS for companion pairing.

## 2. Update / install the Chrome companion

If you already installed the original extension, copy the CONTENTS of chrome-extension into that original extracted extension folder (overwrite files). Go to chrome://extensions, find Trade Invoice Automation and click Reload. Close old dashboard tabs and open the companion using the toolbar. Keep the original installed extension identity to retain its local attempt log and credential vault. Do not uninstall or clear existing storage.

For a new install, extract the project, open chrome://extensions, enable Developer mode, click Load unpacked and select chrome-extension. Chrome asks for access to TRM and permission to attach the bridge. Pairing additionally requests optional access to the specifically selected SPMS website host. Do not grant access to unrelated sites.

## 3. Pair SPMS

1. Open your live SPMS website and the companion in the same Chrome profile.
2. In the companion, scroll to **SPMS connection**.
3. Click Refresh website tabs, select the actual SPMS website/tab, then Pair selected SPMS site. Approve access for that website if Chrome prompts.
4. Return to SPMS and reload the page if necessary. Open Trade Invoices and click Check connection. It should show Companion connected.
5. If pairing is unavailable, use the Download request file option and import its JSON into the companion's SPMS connection section. The request file contains accounting information, so keep it private.

Pairing is limited to one exact website origin, and can be revoked under SPMS connection. The browser's optional host permission may include all pages on that host, but the companion background validates the exact origin including port before accepting an invoice draft. A webpage can only request a draft; it cannot submit a trade invoice or access saved credentials.

## 4. Request trade invoice from SPMS

1. Mark the actual payment Paid using the existing SPMS workflow when it is genuinely paid.
2. In the Active Dashboard or All Payment Requests, click Request Trade Invoice on the Paid record (or open Trade Invoices and choose the Paid record). The company, vendor, payment heading, source currency, original amount, and bank statement description are prefilled. Check the actual TRM supplier: the SPMS vendor may not be the same supplier name.
3. Enter the actual GBP principal debit and separately posted charges / charge description if applicable. GBP can be prefilled with the requested amount, but verify against the bank. The stored settled amount is displayed in the recorded payment currency and is not assumed to be a foreign payment's GBP debit.
4. Upload the payment chunk (.xlsx, CSV, TSV) or paste the Excel header and lines. The supported headers include FOLDER or PROFILE # and TOTAL COST or TOTAL AMOUNT. The payment heading can populate the invoice reference.
5. Alternatively: in Daily Supplier Sheet, search the relevant records, tick the appropriate rows, then click Request trade invoice. The selection is passed to the Trade Invoices page in the same tab. Select the specific Paid payment request. Only folder, source amount and supplier name travel from Daily Supplier Sheet; passenger names are not copied. Select one supplier's rows and verify the currency, because the sheet itself has no currency column.
6. Click Validate & preview. The line amount must exactly equal the original SPMS requested amount. The GBP principal must equal the invoice sheet amount for a GBP payment. For a foreign-currency payment, allocation uses actual GBP debit plus separate charges. If the sheet amount differs, correct the source sheet/payment; the system does not silently change amounts.
7. Confirm the review checkbox and click **Request Trade Invoice**. A draft opens in the Chrome companion with all the values and folder lines filled in. No invoice is posted by this action.
8. In the companion, verify supplier, date, statement descriptions, currency and amounts. Review any repeated rows or non-Closed remarks, then Calculate GBP targets.
9. Connect to TRM (same profile), sign in, select the exact supplier and fetch purchases. Scan & match the displayed closing records. The matcher requires exact whole closing values per folder, including negative refunds. Ambiguous combinations need review.
10. Prepare in TRM, visually check the selected rows, date, reference and invoice total, then click Create trade invoice, review the confirmation and verify the real result in TRM. The companion records the submission attempt by supplier/reference and SPMS payment ID to reduce duplicate posting. Export the audit CSV.
11. Update the SPMS payment status to Trade Invoice only after confirming the actual invoice was created. TRM Reconciled remains a separate workflow. The integration does not write the status automatically, infer invoice numbers, or reconcile bank statements.

## Optional editable TRM credentials

Open TRM credentials inside the companion. Enter the TRM username, password, and a separate vault passphrase (at least 12 characters), then Save encrypted credentials. No actual credentials are included in this package.

To change your login, enter the vault passphrase, choose Unlock & edit, replace username/password, then save. Leaving a replacement password blank retains the existing one. You may also change the vault passphrase or delete the saved credentials. A forgotten vault passphrase cannot be recovered.

To fill: first open the real TRM login page in Chrome. Enter the vault passphrase and click Fill TRM login. The companion decrypts locally and fills only the recognized same-origin TRM login form; it does not click Sign in. Verify and sign in yourself. If the form differs from the supported layout, the companion stops and you can sign in manually. The encryption uses AES-GCM with a passphrase-derived key. Credentials are not sent to SPMS, prefilled in the ZIP, included in exports or stored in plaintext.

## Validation and limitations

- 26 automated tests cover the original exact matching, currency allocation and tab bridge, the SPMS request schema, paid-payment draft handoff simulation, permitted origin validation, THB compatibility and encrypted credential vault. JS syntax checks were performed. The live website and authenticated TRM page were not available for a full end-to-end production test.
- Invoice drafts are transferred locally in Chrome extension session storage (memory-only, expire after 30 minutes); there is no Supabase request queue or multi-user server-side invoice automation. Site pairing and attempt log are browser-profile-local.
- Invoice creation uses the TRM page controls previously shown in screenshots. Live TRM layouts and final invoice acknowledgment still require a controlled test. No actual invoice was posted during development.
- Bank statement descriptions are preserved in the invoice audit; the separate TRM bank reconciliation form has not been integrated.
- SPMS status updates are intentional and manual after success, and duplicate protections are local rather than server-wide.
