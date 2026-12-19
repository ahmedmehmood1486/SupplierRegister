// SPMS Supabase project configuration
// The publishable key is designed for browser use. Never put a secret/service-role key here.
window.SPMS_CONFIG = {
    SUPABASE_URL: "https://soeagcllzvshccofaodt.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_s_K7RiCMbo0Z52FrJGu2lQ_gJZKG3A3"
};

async function createSPMSUser(fullName, email, password, role) {
    const { data, error } = await window.spmsSupabase.functions.invoke(
        "spms-admin-users",
        {
            body: {
                full_name: fullName,
                email,
                password,
                role
            }
        }
    );

    if (error) throw error;
    if (data?.error) throw new Error(data.error);

    return data;
}