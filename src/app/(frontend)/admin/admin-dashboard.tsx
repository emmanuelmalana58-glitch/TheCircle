'use client'

import { useCallback, useEffect, useState } from 'react'

type Status = 'pending' | 'approved' | 'declined'
type Member = { id: string; name: string; username: string; email: string; role: 'member' | 'admin'; status: Status; birthday: string; createdAt: string; avatarUrl?: string }
type MemoryItem = { id: string; description: string; date: string; author: string; url?: string; mime: string; createdAt: string }
type MessageItem = { id: string; text: string; author: string; createdAt: string }
type Data = {
  admin: { id: string; name: string; email: string }
  stats: { members: number; pending: number; memories: number; messages: number; pendingEvents: number }
  members: Member[]
  memories: MemoryItem[]
  memoriesHasMore?: boolean
  messages: MessageItem[]
  events: EventItem[]
  eventsReady?: boolean
}
type EventStatus = 'pending' | 'approved' | 'rejected'
type EventItem = { id: string; title: string; date: string; time?: string; category: string; notes?: string; status: EventStatus; author: string; createdAt: string }
type Tab = 'Members' | 'Memories' | 'Messages' | 'Events'

const pill: Record<Status, string> = {
  pending: 'bg-[#fbefd9] text-[#8a5a14]',
  approved: 'bg-[#e4efd9] text-[#3f5a2f]',
  declined: 'bg-[#f7dfd8] text-[#9a3b28]',
}
const eventPill: Record<EventStatus, string> = { ...pill, rejected: pill.declined }
const eventLabel: Record<EventStatus, string> = { pending: 'Pending approval', approved: 'Approved', rejected: 'Declined' }
const fmtTime = (t: string) => new Date(`1970-01-01T${t}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const small = 'inline-flex min-h-10 items-center justify-center rounded-lg px-3 text-sm font-semibold transition disabled:opacity-50'

function Initials({ name, url }: { name: string; url?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (url) return <img src={url} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />
  return <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f4ddd0] text-sm font-semibold text-[#805240]">{name.split(' ').map(n => n[0]).slice(0, 2).join('')}</span>
}

export default function AdminDashboard() {
  const [data, setData] = useState<Data | null>(null)
  const [tab, setTab] = useState<Tab>('Members')
  const [filter, setFilter] = useState<'all' | Status>('all')
  const [eventFilter, setEventFilter] = useState<'all' | EventStatus>('pending')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [loadError, setLoadError] = useState('')
  // Older memories loaded with "Load more", kept apart from the newest page so refreshing after an action doesn't lose them.
  const [olderMemories, setOlderMemories] = useState<{ items: MemoryItem[]; hasMore: boolean } | null>(null)
  const [loadingMemories, setLoadingMemories] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/admin-api')
      if (res.status === 403 || res.status === 401) { window.location.replace('/login?portal=admin'); return }
      if (!res.ok) throw new Error('Could not load admin data.')
      setData(await res.json()); setLoadError('')
    } catch (e) { setLoadError((e as Error).message) }
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(''), 5000); return () => clearTimeout(t) }, [notice])

  async function run(action: string, id: string, extra: Record<string, string> = {}, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return
    setPending(id)
    try {
      const res = await fetch('/admin-api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id, ...extra }) })
      const result = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(result.error || 'Please try again.')
      if (action === 'removeMemory') setOlderMemories(old => old && { ...old, items: old.items.filter(m => m.id !== id) })
      setNotice('Done.'); await load()
    } catch (e) { setNotice((e as Error).message) } finally { setPending(null) }
  }

  async function signOut() {
    const form = new FormData(); form.set('action', 'logout')
    await fetch('/auth-api', { method: 'POST', body: form })
    window.location.assign('/login?portal=admin')
  }

  if (!data) {
    return <main className="flex min-h-screen items-center justify-center bg-[#f8f9f6] font-sans text-[#30362f]">
      {loadError ? <div role="alert" className="text-center"><p className="mb-3 text-[#9a3b28]">{loadError}</p><button onClick={load} className={`${small} bg-[#df705a] text-[#231d19]`}>Try again</button></div> : <p role="status">Loading…</p>}
    </main>
  }

  const newestIds = new Set(data.memories.map(m => m.id))
  const allMemories = [...data.memories, ...(olderMemories?.items.filter(m => !newestIds.has(m.id)) ?? [])]
  const moreMemories = olderMemories ? olderMemories.hasMore : !!data.memoriesHasMore
  async function loadMoreMemories() {
    const last = allMemories[allMemories.length - 1]
    if (!last || loadingMemories) return
    setLoadingMemories(true)
    try {
      const res = await fetch(`/admin-api?${new URLSearchParams({ memoriesBefore: `${last.createdAt}|${last.id}` })}`)
      const page = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(page.error || 'Could not load more memories.')
      setOlderMemories(old => ({ items: [...(old?.items ?? []), ...page.memories], hasMore: !!page.hasMore }))
    } catch (e) { setNotice((e as Error).message) } finally { setLoadingMemories(false) }
  }

  const members = data.members.filter(m => filter === 'all' || m.status === filter)
  const events = data.events.filter(e => eventFilter === 'all' || e.status === eventFilter)
  const stats = [
    { label: 'Approved members', value: data.stats.members },
    { label: 'Members awaiting approval', value: data.stats.pending, highlight: data.stats.pending > 0 },
    { label: 'Events awaiting approval', value: data.stats.pendingEvents, highlight: data.stats.pendingEvents > 0 },
    { label: 'Memories', value: data.stats.memories },
    { label: 'Messages', value: data.stats.messages },
  ]

  return <div className="min-h-screen bg-[#f8f9f6] font-sans text-[#30362f]">
    <header className="flex min-h-[76px] flex-wrap items-center justify-between gap-3 border-b border-[#e7e9e2] bg-[#fcfcf9] px-5 md:px-9">
      <div className="flex items-center gap-3">
        <span className="h-7 w-7 rounded-full border-[6px] border-[#e9826b]" />
        <span className="font-heading text-2xl font-extrabold tracking-[-1.2px]">circle<span className="text-[#d56852]">.</span></span>
        <span className="rounded-md bg-[#34432e] px-2 py-0.5 text-xs font-semibold uppercase tracking-wider text-white">Admin</span>
      </div>
      <div className="flex items-center gap-2 text-sm">
        <span className="mr-2 hidden text-[#6b7465] sm:inline">{data.admin.email}</span>
        <a href="/" className={`${small} border border-[#d9ddd0] bg-white`}>View circle</a>
        <button onClick={signOut} className={`${small} text-[#9f4935]`}>Sign out</button>
      </div>
    </header>

    <main className="mx-auto max-w-6xl p-5 md:p-9">
      <h1 className="font-heading text-3xl font-bold tracking-[-1px]">Hello, {data.admin.name.split(' ')[0]}.</h1>
      <p className="mt-1 text-sm text-[#6f7768]">Approve new members and keep the circle tidy.</p>

      <div className="mt-7 grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5">
        {stats.map(s => <div key={s.label} className={`rounded-2xl border p-5 ${s.highlight ? 'border-[#ecd2a3] bg-[#fdf6e7]' : 'border-[#e2e6d9] bg-white'}`}>
          <p className="font-heading text-3xl font-bold">{s.value}</p><p className="mt-1 text-sm text-[#6b7465]">{s.label}</p>
        </div>)}
      </div>

      <div role="tablist" aria-label="Admin sections" className="mt-8 flex gap-1 border-b border-[#e2e6d9]">
        {(['Members', 'Events', 'Memories', 'Messages'] as Tab[]).map(t => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`min-h-11 border-b-2 px-4 text-sm font-semibold ${tab === t ? 'border-[#d56852] text-[#a54432]' : 'border-transparent text-[#646b60]'}`}>
          {t}{t === 'Members' && data.stats.pending > 0 && <span className="ml-2 rounded-full bg-[#d9715c] px-2 py-0.5 text-xs text-white">{data.stats.pending}</span>}{t === 'Events' && data.stats.pendingEvents > 0 && <span className="ml-2 rounded-full bg-[#d9715c] px-2 py-0.5 text-xs text-white">{data.stats.pendingEvents}</span>}
        </button>)}
      </div>

      {tab === 'Members' && <section className="mt-6">
        <div className="mb-4 flex flex-wrap gap-2">
          {(['all', 'pending', 'approved', 'declined'] as const).map(f => <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f} className={`min-h-10 rounded-full px-4 text-sm capitalize ${filter === f ? 'bg-[#e8eddf] font-semibold text-[#465c36]' : 'text-[#70776a] hover:bg-[#edf0e7]'}`}>{f}</button>)}
        </div>
        <ul className="divide-y divide-[#edf0e6] overflow-hidden rounded-2xl border border-[#e2e6d9] bg-white">
          {members.map(m => <li key={m.id} className="flex flex-wrap items-center gap-4 p-4">
            <Initials name={m.name} url={m.avatarUrl} />
            <div className="min-w-0 flex-1 basis-48">
              <p className="truncate text-sm font-semibold">{m.name} <span className="font-normal text-[#6c7562]">@{m.username}</span></p>
              <p className="truncate text-xs text-[#6c7562]">{m.email} · Joined {new Date(m.createdAt).toLocaleDateString()}</p>
            </div>
            {m.role === 'admin' && <span className="rounded-md bg-[#34432e] px-2 py-0.5 text-xs font-semibold text-white">Admin</span>}
            <span className={`rounded-full px-3 py-1 text-xs font-semibold capitalize ${pill[m.status]}`}>{m.status}</span>
            {m.role !== 'admin' && m.id !== data.admin.id && <div className="flex flex-wrap gap-2">
              {m.status !== 'approved' && <button disabled={pending === m.id} onClick={() => run('setStatus', m.id, { status: 'approved' })} className={`${small} bg-[#df705a] text-[#231d19]`}>Approve</button>}
              {m.status !== 'declined' && <button disabled={pending === m.id} onClick={() => run('setStatus', m.id, { status: 'declined' })} className={`${small} border border-[#d9ddd0]`}>{m.status === 'approved' ? 'Revoke' : 'Decline'}</button>}
              <button disabled={pending === m.id} onClick={() => run('removeMember', m.id, {}, `Permanently remove ${m.name} and everything they shared?`)} className={`${small} text-[#9a3b28]`}>Remove</button>
            </div>}
          </li>)}
          {!members.length && <li className="p-10 text-center text-sm text-[#6d7665]">No members in this view.</li>}
        </ul>
      </section>}

      {tab === 'Events' && <section className="mt-6">
        <div className="mb-4 flex flex-wrap gap-2">
          {(['pending', 'approved', 'rejected', 'all'] as const).map(f => <button key={f} onClick={() => setEventFilter(f)} aria-pressed={eventFilter === f} className={`min-h-10 rounded-full px-4 text-sm ${eventFilter === f ? 'bg-[#e8eddf] font-semibold text-[#465c36]' : 'text-[#70776a] hover:bg-[#edf0e7]'}`}>{f === 'rejected' ? 'Declined' : f === 'pending' ? 'Pending approval' : f === 'approved' ? 'Approved' : 'All'}</button>)}
        </div>
        <ul className="divide-y divide-[#edf0e6] overflow-hidden rounded-2xl border border-[#e2e6d9] bg-white">
          {events.map(e => <li key={e.id} className="flex flex-wrap items-center gap-4 p-4">
            <div className="min-w-0 flex-1 basis-56">
              <p className="break-words text-sm font-semibold">{e.title} <span className="font-normal text-[#6c7562]">· {e.category}</span></p>
              <p className="text-xs text-[#6c7562]">{new Date(e.date).toLocaleDateString(undefined, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}{e.time ? ` · ${fmtTime(e.time)}` : ''} · Proposed by {e.author}</p>
              {e.notes && <p className="mt-1 break-words text-sm text-[#4f574a]">{e.notes}</p>}
            </div>
            <span className={`rounded-full px-3 py-1 text-xs font-semibold ${eventPill[e.status]}`}>{eventLabel[e.status]}</span>
            <div className="flex flex-wrap gap-2">
              {e.status === 'pending' && <><button disabled={pending === e.id} onClick={() => run('reviewEvent', e.id, { decision: 'approve' })} className={`${small} bg-[#df705a] text-[#231d19]`}>Approve</button>
              <button disabled={pending === e.id} onClick={() => run('reviewEvent', e.id, { decision: 'reject' })} className={`${small} border border-[#d9ddd0]`}>Decline</button></>}
              <button disabled={pending === e.id} onClick={() => run('removeEvent', e.id, {}, `Delete “${e.title}”?`)} className={`${small} text-[#9a3b28]`}>Delete</button>
            </div>
          </li>)}
          {!events.length && <li className="p-10 text-center text-sm text-[#6d7665]">{data.eventsReady === false ? 'Events need a one-time database update (apply supabase/migrations/20260104000000_events.sql).' : eventFilter === 'pending' ? 'No events are waiting for approval.' : 'No events in this view.'}</li>}
        </ul>
      </section>}

      {tab === 'Memories' && <section className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {allMemories.map(m => <article key={m.id} className="overflow-hidden rounded-2xl border border-[#e2e6d9] bg-white">
          <div className="flex h-44 items-center justify-center bg-[#eee8df] text-sm text-[#846c5c]">
            {m.url && m.mime.startsWith('image/')
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={m.url} alt={m.description || 'Shared memory'} loading="lazy" decoding="async" className="h-full w-full object-cover" />
              : m.url ? <video src={m.url} controls preload="none" className="h-full w-full object-cover" /> : 'No preview'}
          </div>
          <div className="p-4">
            {m.description && <p className="text-sm">{m.description}</p>}
            <p className="mt-1 text-xs text-[#6c7562]">{m.author} · {new Date(m.date).toLocaleDateString(undefined, { timeZone: 'UTC' })}</p>
            <button disabled={pending === m.id} onClick={() => run('removeMemory', m.id, {}, 'Delete this memory and its file?')} className={`${small} -ml-3 mt-1 text-[#9a3b28]`}>Delete</button>
          </div>
        </article>)}
        {!allMemories.length && <p className="col-span-full rounded-2xl border border-dashed border-[#ccd4c1] bg-white p-10 text-center text-sm text-[#6d7665]">No memories shared yet.</p>}
        {moreMemories && <div className="col-span-full flex justify-center"><button type="button" disabled={loadingMemories} onClick={loadMoreMemories} className={`${small} border border-[#e2e6d9] bg-white text-[#465c36]`}>{loadingMemories ? 'Loading…' : 'Load more memories'}</button></div>}
      </section>}

      {tab === 'Messages' && <section className="mt-6">
        <ul className="divide-y divide-[#edf0e6] overflow-hidden rounded-2xl border border-[#e2e6d9] bg-white">
          {data.messages.map(m => <li key={m.id} className="flex items-start gap-4 p-4">
            <div className="min-w-0 flex-1"><p className="break-words text-sm">{m.text}</p><p className="mt-1 text-xs text-[#6c7562]">{m.author} · {new Date(m.createdAt).toLocaleString()}</p></div>
            <button disabled={pending === m.id} onClick={() => run('removeMessage', m.id, {}, 'Delete this message?')} className={`${small} text-[#9a3b28]`}>Delete</button>
          </li>)}
          {!data.messages.length && <li className="p-10 text-center text-sm text-[#6d7665]">No messages yet.</li>}
        </ul>
      </section>}
    </main>
    {notice && <div role="status" className="fixed bottom-5 left-1/2 z-50 w-[calc(100%-32px)] max-w-md -translate-x-1/2 rounded-xl bg-[#34432e] px-5 py-4 text-sm text-white shadow-lg">{notice}</div>}
  </div>
}
