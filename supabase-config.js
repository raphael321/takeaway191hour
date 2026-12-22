/* ==========================================================================
   Take Away 191 — Supabase Public Config
   Uses the modern Publishable key (safe for client-side apps).
   All tables in schema `tahour` are protected by Row Level Security (RLS)
   and restricted strictly to `tahour.authorized_users` via Supabase Auth.
   NEVER put service_role / secret keys in frontend code!
   ========================================================================== */

window.TA191_SUPABASE_CONFIG = {
  url: 'https://uxhqrfvzkugdyeeahlnb.supabase.co',
  publishableKey: 'sb_publishable_UiAwCcg9Tgm91eo16p-pzA_iSN83wES',
  schema: 'tahour'
};
