import 'server-only'
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import { supabaseAnonKey, supabaseUrl } from './env'

/**
 * Cookie-backed Supabase Auth client acting as the signed-in visitor.
 * Use only for sign-in / sign-out / reading the session. Data access goes
 * through adminClient() once the user has been verified.
 */
export async function authClient() {
  const store = await cookies()
  return createServerClient(supabaseUrl(), supabaseAnonKey(), {
    cookies: {
      getAll: () => store.getAll(),
      setAll: list => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options))
        } catch {
          // Called from a context that cannot set cookies; safe to ignore.
        }
      },
    },
  })
}
