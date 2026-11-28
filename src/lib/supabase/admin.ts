import 'server-only'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { supabaseServiceKey, supabaseUrl } from './env'

let client: SupabaseClient | undefined

/**
 * Service-role client. Bypasses RLS, so it must only be used in server code
 * AFTER the caller has been authenticated/authorised (see lib/session.ts).
 */
export function adminClient(): SupabaseClient {
  client ??= createClient(supabaseUrl(), supabaseServiceKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  return client
}
