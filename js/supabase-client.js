
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = "https://mqrxvthmmdspihkutoqd.supabase.co";

const SUPABASE_PUBLISHABLE_KEY = "sb_publishable__1fK1XQH45-SIPE8hQ3jEA_WZ57wWTf";

export const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  }
);

