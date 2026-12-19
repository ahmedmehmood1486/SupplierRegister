SPMS - SUPABASE CONNECTED FRONTEND

Files:
- index.html: existing burgundy/charcoal/ivory UI, with demo code removed
- js/config.js: project URL and browser-safe publishable key
- js/supabase.js: Supabase client initialization
- js/app.js: Auth, payment CRUD, reports, CSV, user administration UI
- supabase/functions/spms-admin-users/index.ts: secure Edge Function for admin user creation/deactivation

IMPORTANT SETUP:
1. Serve this folder from a web server (not by double-clicking index.html). For example:
   python -m http.server 8000
   Then open http://localhost:8000
2. Confirm the existing SQL schema, RLS policies and functions are in place.
3. Create the first user in Supabase Dashboard > Authentication > Users.
4. Ensure the matching public.spms_users profile exists. If not, insert/upsert it using that Auth user's UUID:
   INSERT INTO public.spms_users (id, full_name, email, role, is_active)
   VALUES ('AUTH_USER_UUID', 'Your Name', 'your@email.com', 'Admin', true)
   ON CONFLICT (id) DO UPDATE SET role='Admin', is_active=true;
5. Deploy the Edge Function for admin user management:
   - Install and log in to Supabase CLI
   - Link the project: supabase link --project-ref soeagcllzvshccofaodt
   - Set function secrets:
     supabase secrets set SUPABASE_ANON_KEY="YOUR_PUBLISHABLE_OR_ANON_KEY" SUPABASE_SERVICE_ROLE_KEY="YOUR_SERVER_SECRET_KEY"
     (If SUPABASE_URL is not automatically available, set it too.)
   - Deploy: supabase functions deploy spms-admin-users
   The secret/service-role key belongs only in Edge Function secrets, never in js/config.js.
6. Test login, list/create/edit payments, filters, CSV export and admin-only delete.

NOTES:
- Payment requests are loaded from public.spms_payment_requests.
- User profiles are loaded from public.spms_users.
- New user creation and deactivation require the Edge Function above.
- "Remove" is implemented as deactivation to preserve historical references. It blocks SPMS access; it does not delete the Auth identity.
- Existing browser localStorage sample/demo data is not imported automatically. Import any real records before relying on the new app.
- This frontend expects the table/column names verified in your Supabase project.

ROOT DEPLOYMENT - PYTHON/GITHUB ACTIONS INTEGRATION

1. Extract this ZIP and upload its CONTENTS (not the surrounding extracted folder) to the root of SupplierRegister, on main. The repository root must contain index.html, daily-supplier-sheet.html, js/, supabase/, and .nojekyll.
2. GitHub Pages: choose Deploy from a branch, main, /(root). Keep HTTPS enabled. Open the published website, not a local file:// URL.
3. For local testing, serve this folder at http://localhost:8000; e.g. py -m http.server 8000 --bind 127.0.0.1 if Python is installed. Internet access is still required for Supabase and TRM automation. No local backend or Chrome extension is needed.
4. Existing SPMS Supabase schema/auth, Python queue migration and worker token configuration are prerequisites. The separate TRM_Backend_Browser repository and its verified GitHub Actions workflow are unchanged.
5. Sign in as Admin. The Request Trade Invoice button is available for Paid records. Validate payment ID, supplier, reference, date, source total, exact folder lines, GBP debit, and fees. Requesting an invoice queues a scan; it does not post it.
6. Optional automatic dispatch: deploy supabase/functions/spms-trm-dispatch/index.ts to your SPMS Supabase project. Set GITHUB_REPO_OWNER, GITHUB_REPO_NAME, GITHUB_REPO_BRANCH, GITHUB_DISPATCH_TOKEN (restricted token for the secondary repository with Actions: Read and write), and SPMS_ALLOWED_ORIGIN (exact HTTPS website origin; add approved http://localhost:8000 only for local testing). Keep tokens in Supabase secrets, never in browser files. The source is included for deployment; placing it in GitHub Pages does not deploy the Edge Function.
7. If dispatch is not configured, manually run SPMS TRM Python Worker in process mode after queueing a request. Do not send a duplicate request. Refresh the Trade Invoices page to see the preview.
8. Keep TRM_ENABLE_POSTING=false throughout the preview test. Review actual matching records and values before considering authorization to enable posting.

This package intentionally excludes the obsolete Chrome extension, local Node.js server and original private documents. It retains the existing website configuration, features, and Admin-only trade access. No live credentials or private payment document were added.
