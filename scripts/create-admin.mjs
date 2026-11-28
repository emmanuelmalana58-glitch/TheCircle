// Creates (or promotes) an admin account.
//
//   npm run create-admin -- you@example.com "a-strong-password" "Your Name"
//
// Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from .env.local.
import { createClient } from '@supabase/supabase-js'

const [email, password, name = 'Admin'] = process.argv.slice(2)
const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!email || !password) {
  console.error('Usage: npm run create-admin -- <email> <password> [name]')
  process.exit(1)
}
if (password.length < 8) {
  console.error('Password must be at least 8 characters.')
  process.exit(1)
}
if (!url || !key) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local')
  process.exit(1)
}

const supabase = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

let userId
const created = await supabase.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
  user_metadata: { name, username: email.split('@')[0] },
})

if (created.error) {
  // Already exists? Promote the existing account and reset its password.
  const list = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 })
  const existing = list.data?.users?.find(u => u.email?.toLowerCase() === email.toLowerCase())
  if (!existing) {
    console.error('Could not create user:', created.error.message)
    process.exit(1)
  }
  userId = existing.id
  const updated = await supabase.auth.admin.updateUserById(userId, { password, email_confirm: true })
  if (updated.error) {
    console.error('Could not update existing user:', updated.error.message)
    process.exit(1)
  }
} else {
  userId = created.data.user.id
}

const { error } = await supabase.from('profiles').update({ role: 'admin', status: 'approved' }).eq('id', userId)
if (error) {
  console.error('Could not set admin role (did you run the SQL migration?):', error.message)
  process.exit(1)
}
console.log(`Admin ready: ${email}\nSign in at /login using the Admin portal.`)
