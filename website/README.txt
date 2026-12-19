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

TRADE INVOICE INTEGRATION (v2.0):
- Added Trade Invoices workspace and Request Trade Invoice action for Paid records.
- Existing Daily Supplier Sheet selection can be carried into the trade invoice workflow.
- Validate source total, bank debit, currency and supplier, then send the draft to the paired Chrome companion.
- No database migration, status automation or new service-role key required.
- See the parent package INSTALLATION.md for pairing and complete instructions.
