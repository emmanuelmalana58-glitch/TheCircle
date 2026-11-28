import { adminClient } from '@/lib/supabase/admin'
import { authClient } from '@/lib/supabase/server'
import { storeMedia } from '@/lib/media-storage'
import { getProfile, type ProfileRow } from '@/lib/session'
import { ALLOWED_MEDIA, isValidDate, safeExtension, sameOrigin, setupHint } from '@/lib/circle-shared'

const fail = (error: string, status = 400) => Response.json({ error }, { status })

/** Who am I? Used by the login page to skip straight in when already signed in. */
export async function GET() {
  const profile = await getProfile()
  if (!profile) return Response.json({ user: null })
  return Response.json({ user: { name: profile.name, role: profile.role, status: profile.status } })
}

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail('Invalid request origin.', 403)
    const form = await request.formData()
    const action = String(form.get('action') || '')
    const text = (key: string, max = 1000) => String(form.get(key) || '').trim().slice(0, max)

    if (action === 'logout') {
      const supabase = await authClient()
      await supabase.auth.signOut({ scope: 'local' })
      return Response.json({ ok: true })
    }

    if (action === 'login') {
      const portal = text('portal', 10) === 'admin' ? 'admin' : 'member'
      const email = text('email', 254).toLowerCase()
      const password = text('password', 200)
      if (!email || !password) return fail('Enter your email and password.')

      const supabase = await authClient()
      const { data, error } = await supabase.auth.signInWithPassword({ email, password })
      if (error || !data.user) return fail('Incorrect email or password.', 401)

      const { data: row, error: profileError } = await adminClient().from('profiles').select('*').eq('id', data.user.id).maybeSingle()
      if (profileError) throw profileError
      const profile = row as ProfileRow | null
      const reject = async (message: string, status = 403) => {
        await supabase.auth.signOut({ scope: 'local' })
        return fail(message, status)
      }
      if (!profile) return reject('This account has no Circle profile.')

      if (portal === 'admin') {
        if (profile.role !== 'admin' || profile.status !== 'approved') return reject('This account does not have admin access.')
        return Response.json({ ok: true, redirect: '/admin' })
      }
      if (profile.status === 'pending') return reject('Your membership is still awaiting admin approval.')
      if (profile.status === 'declined') return reject('Your membership request was declined. Please contact an admin.')
      return Response.json({ ok: true, redirect: '/' })
    }

    if (action === 'register') {
      const name = text('name', 80)
      const username = text('username', 40)
      const email = text('email', 254).toLowerCase()
      const password = text('password', 200)
      const birthday = text('birthday', 10)
      if (!name || !/^[A-Za-z0-9_.-]{2,40}$/.test(username)) return fail('Enter your name and a username of 2–40 letters, numbers, dots, dashes or underscores.')
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Enter a valid email address.')
      if (password.length < 8) return fail('Your password must be at least 8 characters.')
      if (!isValidDate(birthday) || birthday > new Date().toISOString().slice(0, 10) || birthday < '1900-01-01') return fail('Enter a valid birthday.')
      const avatar = form.get('avatar')
      if (!(avatar instanceof File) || !avatar.size || !ALLOWED_MEDIA.test(avatar.type) || !avatar.type.startsWith('image/') || avatar.size > 4 * 1024 * 1024) {
        return fail('Choose a profile photo (JPG, PNG, WebP…) smaller than 4 MB.')
      }

      const admin = adminClient()
      const escaped = username.replace(/[\\%_]/g, '\\$&')
      const { data: taken, error: takenError } = await admin.from('profiles').select('id').ilike('username', escaped).limit(1)
      if (takenError) throw takenError
      if (taken?.length) return fail('That username is taken. Try another.')

      // Admin approval is the gate, so no email confirmation is required.
      const created = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name, username, birthday } })
      if (created.error || !created.data.user) {
        const message = created.error?.message ?? ''
        const hint = setupHint(created.error)
        if (hint) return fail(hint, 500)
        console.error('[auth-api] createUser failed:', message)
        return fail(/already|registered|exists/i.test(message) ? 'An account with that email already exists.' : 'We couldn’t create your account. Please try again.', 400)
      }
      const userId = created.data.user.id

      let path: string
      try {
        path = await storeMedia({ data: Buffer.from(await avatar.arrayBuffer()), mimeType: avatar.type, ext: safeExtension(avatar.name, avatar.type), owner: userId, kind: 'avatar' })
      } catch (uploadError) {
        await admin.auth.admin.deleteUser(userId) // roll back so they can retry
        console.error('[auth-api] avatar upload failed:', (uploadError as Error).message)
        return fail(setupHint(uploadError) ?? 'Your profile photo couldn’t be uploaded. Please try again.', 500)
      }
      await admin.from('profiles').update({ avatar_path: path, avatar_mime: avatar.type }).eq('id', userId)
      return Response.json({ ok: true, message: 'Registration received. An admin must approve your account before you can sign in.' })
    }

    return fail('Unknown action.')
  } catch (error) {
    console.error('[auth-api]', error)
    return fail(setupHint(error) ?? 'Something went wrong. Please try again.', 500)
  }
}
