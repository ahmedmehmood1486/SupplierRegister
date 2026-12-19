// Supabase Edge Function: spms-admin-users
// Deploy with Supabase CLI. Set SUPABASE_URL, SUPABASE_ANON_KEY and
// SUPABASE_SERVICE_ROLE_KEY as function secrets; never expose the service role key in the browser.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Missing authorization token" }, 401);

  const callerClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
  const { data: { user: caller }, error: authError } = await callerClient.auth.getUser();
  if (authError || !caller) return json({ error: "Invalid or expired session" }, 401);

  const adminClient = createClient(url, serviceKey);
  const { data: profile, error: profileError } = await adminClient
    .from("spms_users").select("role,is_active").eq("id", caller.id).maybeSingle();
  if (profileError || !profile || profile.role !== "Admin" || !profile.is_active) {
    return json({ error: "Administrator access required" }, 403);
  }

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }

  if (body.action === "create") {
    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const role = body.role === "Admin" ? "Admin" : "User";
    if (!name || !email || password.length < 8) return json({ error: "Name, valid email and password of at least 8 characters are required" }, 400);

    const { data: created, error: createError } = await adminClient.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { full_name: name }
    });
    if (createError || !created.user) return json({ error: createError?.message || "Could not create user" }, 400);

    const { error: upsertError } = await adminClient.from("spms_users").upsert({
      id: created.user.id, full_name: name, email, role, is_active: true
    }, { onConflict: "id" });
    if (upsertError) {
      await adminClient.auth.admin.deleteUser(created.user.id);
      return json({ error: "User created but profile setup failed: " + upsertError.message }, 500);
    }
    return json({ success: true, user_id: created.user.id });
  }

  if (body.action === "deactivate") {
    const userId = String(body.user_id || "");
    if (!userId) return json({ error: "user_id is required" }, 400);
    if (userId === caller.id) return json({ error: "You cannot deactivate your own account" }, 400);
    const { error } = await adminClient.from("spms_users").update({ is_active: false }).eq("id", userId);
    if (error) return json({ error: error.message }, 400);
    return json({ success: true });
  }

  return json({ error: "Unsupported action" }, 400);
});
