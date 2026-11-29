// Initialize Supabase client
(() => {
    if (!window.SPMS_CONFIG?.SUPABASE_URL || !window.SPMS_CONFIG?.SUPABASE_ANON_KEY) {
        throw new Error("SPMS Supabase configuration is missing.");
    }
    if (!window.supabase?.createClient) {
        throw new Error("Supabase JavaScript SDK did not load.");
    }
    window.spmsSupabase = window.supabase.createClient(
        window.SPMS_CONFIG.SUPABASE_URL,
        window.SPMS_CONFIG.SUPABASE_ANON_KEY,
        { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }
    );
    console.info("SPMS Supabase client initialized.");
})();
