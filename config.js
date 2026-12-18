// ============================================================================
// JEWEL STORE — Customer App Configuration
// ============================================================================
// Isi SUPABASE_URL dan SUPABASE_ANON_KEY dari Project Settings > API di Supabase.
// JANGAN pernah menaruh service_role key di file frontend ini!

export const APP_CONFIG = {
  APP_NAME: "JEWEL STORE",
  TAGLINE: "YOUR PREMIUM MLBB ACCOUNT STORE",
  SUPABASE_URL: "https://ghqwvqrknpvtaygdrriz.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_2ggeHu9NTsbpBmMA8Jv1Sw_zR75N57h",
  EMAIL_VERIFICATION_URL: "",
  DEFAULT_WHATSAPP: "6281234567890",
  ITEMS_PER_PAGE: 6,
};

export function isSupabaseConfigured() {
  return (
    APP_CONFIG.SUPABASE_URL &&
    !APP_CONFIG.SUPABASE_URL.includes("YOUR_PROJECT_ID") &&
    APP_CONFIG.SUPABASE_ANON_KEY &&
    !APP_CONFIG.SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY")
  );
}
