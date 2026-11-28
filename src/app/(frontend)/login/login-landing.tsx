'use client'

import { useEffect, useState, type FormEvent } from 'react'
import PasswordInput from '../password-input'

type Portal = 'member' | 'admin'
type Mode = 'signin' | 'join'
type Me = { name: string; role: 'member' | 'admin'; status: string } | null

const HERO = 'https://images.unsplash.com/photo-1511632765486-a01980e01a18?w=1600&q=85'
const fieldBase = 'min-h-11 w-full rounded-xl border border-[#e0e3d8] bg-white px-3.5 py-2.5 text-sm text-[#30362f] placeholder:text-[#9aa092] focus:border-[#d7715e]'
const field = `mt-1.5 ${fieldBase}`

function Logo({ light = false }: { light?: boolean }) {
  return (
    <a href="/login" aria-label="Circle" className="inline-flex items-center gap-2.5">
      <span className={`h-8 w-8 rounded-full border-[7px] ${light ? 'border-[#f4a593]' : 'border-[#e9826b]'}`} />
      <span className={`font-heading text-[30px] font-extrabold tracking-[-1.5px] ${light ? 'text-white' : ''}`}>circle<span className={light ? 'text-[#f4a593]' : 'text-[#d56852]'}>.</span></span>
    </a>
  )
}

export default function LoginLanding() {
  const [portal, setPortal] = useState<Portal>(() => (new URLSearchParams(window.location.search).get('portal') === 'admin' ? 'admin' : 'member'))
  const [mode, setMode] = useState<Mode>('signin')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [me, setMe] = useState<Me>(null)
  const [photoName, setPhotoName] = useState('')
  const isAdmin = portal === 'admin'
  const joining = !isAdmin && mode === 'join'

  useEffect(() => {
    fetch('/auth-api').then(r => r.json()).then(r => setMe(r.user)).catch(() => {})
  }, [])

  function choosePortal(next: Portal) {
    setPortal(next); setMode('signin'); setError(''); setSuccess('')
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    form.set('action', joining ? 'register' : 'login')
    form.set('portal', portal)
    setBusy(true); setError(''); setSuccess('')
    try {
      const res = await fetch('/auth-api', { method: 'POST', body: form })
      const result = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(result.error || 'Please try again.')
      if (joining) {
        setSuccess(result.message || 'Registration received.')
        setMode('signin')
        ;(e.target as HTMLFormElement).reset?.()
        setPhotoName('')
      } else {
        window.location.assign(result.redirect || '/')
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function signOut() {
    const form = new FormData(); form.set('action', 'logout')
    await fetch('/auth-api', { method: 'POST', body: form })
    setMe(null)
  }

  return (
    <main className="grid min-h-screen bg-[#f8f9f6] font-sans text-[#30362f] lg:grid-cols-[1.05fr_1fr]">
      {/* Hero */}
      <section aria-hidden={false} className="relative hidden min-h-screen overflow-hidden bg-[#435a4c] lg:block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={HERO} alt="Friends watching the sun set over the ocean" className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#182e29]/90 via-[#1b3028]/35 to-[#182e29]/25" />
        <div className="relative flex h-full flex-col justify-between p-12 text-white">
          <Logo light />
          <div className="max-w-md">
            <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/50 bg-[#20392c]/50 px-3 py-1.5 text-xs font-medium">Invite-only · Just us. Always.</span>
            <h2 className="font-heading text-[44px] font-semibold leading-[1.15] tracking-[-1.2px]">Same people.<br />A thousand stories.</h2>
            <p className="mt-4 text-base leading-relaxed text-white/90">A private corner of the internet for your favorite people. Photos, plans and the group chat, all in one happy place.</p>
          </div>
        </div>
      </section>

      {/* Form */}
      <section className="flex min-h-screen flex-col px-5 py-8 sm:px-10">
        <div className="lg:hidden"><Logo /></div>
        <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center py-10">
          <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[1.5px] text-[#727b69]"><span className={`h-1.5 w-1.5 rounded-full ${isAdmin ? 'bg-[#567047]' : 'bg-[#d3785e]'}`} />{isAdmin ? 'Admin portal' : 'Member portal'}</p>
          <h1 className="font-heading text-[32px] font-bold leading-tight tracking-[-1px]">
            {isAdmin ? 'Manage the circle.' : joining ? 'There’s a place for you here.' : 'Welcome back to your circle.'}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#6b7562]">
            {isAdmin ? 'Approve new members and keep things tidy. Admin accounts only.' : joining ? 'We keep things personal. An admin will approve your request before you can sign in.' : 'Sign in to catch up with your favorite people.'}
          </p>

          <div role="tablist" aria-label="Choose how to sign in" className="mt-7 grid grid-cols-2 gap-1 rounded-2xl bg-[#eceee5] p-1">
            {(['member', 'admin'] as const).map(p => (
              <button key={p} type="button" role="tab" aria-selected={portal === p} onClick={() => choosePortal(p)}
                className={`min-h-11 rounded-xl text-sm font-semibold transition ${portal === p ? (p === 'admin' ? 'bg-[#34432e] text-white shadow-sm' : 'bg-white text-[#a54432] shadow-sm') : 'text-[#646b60] hover:text-[#30362f]'}`}>
                {p === 'member' ? 'Member' : 'Admin'}
              </button>
            ))}
          </div>

          {me && (
            <div role="status" className="mt-5 rounded-2xl border border-[#dfe5d5] bg-white p-4 text-sm">
              <p>Signed in as <strong>{me.name}</strong>.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <a href={me.role === 'admin' && isAdmin ? '/admin' : '/'} className="inline-flex min-h-11 items-center rounded-xl bg-[#df705a] px-4 font-semibold text-[#231d19]">Continue</a>
                {me.role === 'admin' && !isAdmin && <a href="/admin" className="inline-flex min-h-11 items-center rounded-xl border border-[#d9ddd0] px-4 font-semibold">Admin dashboard</a>}
                <button type="button" onClick={signOut} className="min-h-11 rounded-xl px-3 font-medium text-[#9f4935]">Not you? Sign out</button>
              </div>
            </div>
          )}

          <form onSubmit={submit} className="mt-6 space-y-4" noValidate={false}>
            {joining && (
              <>
                <label className="block text-sm font-medium">Real name<input className={field} name="name" autoComplete="name" required maxLength={80} /></label>
                <label className="block text-sm font-medium">Username<input className={field} name="username" autoComplete="username" required minLength={2} maxLength={40} pattern="[A-Za-z0-9_.\-]+" title="Letters, numbers, dots, dashes and underscores" /></label>
                <label className="block text-sm font-medium">Profile picture
                  <input className={`${field} file:mr-3 file:rounded-lg file:border-0 file:bg-[#f4ddd0] file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-[#805240]`} name="avatar" type="file" accept="image/jpeg,image/png,image/webp,image/gif" required onChange={e => setPhotoName(e.target.files?.[0]?.name ?? '')} />
                  <span className="mt-1 block text-xs font-normal text-[#657357]">{photoName || 'Choose an image up to 4 MB.'}</span>
                </label>
                <label className="block text-sm font-medium">Birthday<input className={field} name="birthday" type="date" min="1900-01-01" max={new Date().toISOString().slice(0, 10)} required /></label>
              </>
            )}
            <label className="block text-sm font-medium">Email address<input className={field} name="email" type="email" autoComplete="email" required placeholder="you@example.com" /></label>
            <div>
              <label htmlFor="password" className="block text-sm font-medium">Password</label>
              {/* key: remount (hide the password again) whenever the portal or sign-in / join mode changes */}
              <PasswordInput key={`${portal}-${mode}`} id="password" name="password" className={fieldBase} wrapperClassName="mt-1.5" minLength={joining ? 8 : undefined} autoComplete={joining ? 'new-password' : 'current-password'} required />
            </div>

            {error && <p role="alert" className="rounded-xl border border-[#f0c9c0] bg-[#fdf0ec] px-4 py-3 text-sm text-[#9a3b28]">{error}</p>}
            {success && <p role="status" className="rounded-xl border border-[#cfdcc3] bg-[#f0f5ea] px-4 py-3 text-sm text-[#3f5a2f]">{success}</p>}

            <button disabled={busy} className={`inline-flex min-h-12 w-full items-center justify-center rounded-xl text-sm font-semibold transition disabled:opacity-60 ${isAdmin ? 'bg-[#34432e] text-white hover:bg-[#2a3825]' : 'bg-[#df705a] text-[#231d19] hover:bg-[#d96049]'}`}>
              {busy ? 'One moment…' : joining ? 'Request to join Circle' : isAdmin ? 'Sign in as admin' : 'Sign in'}
            </button>
          </form>

          {isAdmin && <p className="mt-5 rounded-xl bg-[#eef1e8] px-4 py-3 text-xs leading-relaxed text-[#566049]">No admin account yet? Admins are created by whoever runs the site: in the project folder run <code className="rounded bg-white px-1 py-0.5">npm run create-admin -- you@example.com "password" "Your Name"</code>, then sign in here.</p>}

          {!isAdmin && (
            <button type="button" className="mt-4 min-h-11 w-full text-sm font-medium text-[#9f4935]" onClick={() => { setMode(joining ? 'signin' : 'join'); setError(''); setSuccess('') }}>
              {joining ? 'Already a member? Sign in' : 'New around here? Request to join'}
            </button>
          )}
        </div>
        <p className="text-center text-xs text-[#717b67]">A little corner of the internet, just for us.</p>
      </section>
    </main>
  )
}
