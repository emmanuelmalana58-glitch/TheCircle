import 'server-only'
import { adminClient } from './supabase/admin'
import { authClient } from './supabase/server'

export type Role = 'member' | 'admin'
export type Status = 'pending' | 'approved' | 'declined'

export type ProfileRow = {
  id: string
  email: string
  name: string
  username: string
  birthday: string
  avatar_path: string | null
  avatar_mime: string | null
  bio: string | null
  role: Role
  status: Status
  typing_at: string | null
  last_seen_at?: string | null
  created_at: string
}

export const PROFILE_PUBLIC_COLUMNS = 'id,name,username,birthday,avatar_path,avatar_mime,bio,role,status,typing_at'

/** The verified signed-in profile (any status), or null. */
export async function getProfile(): Promise<ProfileRow | null> {
  const supabase = await authClient()
  // getUser() validates the token with Supabase Auth (never trust the cookie alone).
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) return null
  const { data: profile } = await adminClient().from('profiles').select('*').eq('id', data.user.id).maybeSingle()
  return (profile as ProfileRow | null) ?? null
}

/** Signed-in AND approved by an admin. */
export async function getMember(): Promise<ProfileRow | null> {
  const profile = await getProfile()
  return profile?.status === 'approved' ? profile : null
}

/** Signed-in, approved, and has the admin role. */
export async function getAdmin(): Promise<ProfileRow | null> {
  const profile = await getMember()
  return profile?.role === 'admin' ? profile : null
}
