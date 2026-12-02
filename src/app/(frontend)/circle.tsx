'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type TouchEvent as ReactTouchEvent } from 'react'
import PasswordInput from './password-input'
import { Avatar, Icon, Lightbox, Modal, Photo, button, input, type IconName } from './ui'
import type { Media, Memory, Person } from './circle-types'
import { useChat } from './_chat/use-chat'
import { needsDirectUpload, uploadDirect } from '@/lib/upload-client'
import { GroupChat } from './_chat/group-chat'
import { ChatPreview } from './_chat/chat-preview'
import { useMemoryFeed, type MemoryFeed, type MemorySort } from './_memories/use-memory-feed'
import { LoadMore } from './_memories/load-more'
import { GalleryToolbar, MemoryTabs, NewAlbumButton, SelectionBar, SORTS, useStoredChoice, type ViewSize } from './_memories/gallery-controls'

type Album = { id: string; title: string; description?: string; createdAt: string; authorId?: string; author?: Person; memoryCount: number; cover?: Media }
type Data = { user: Person | null; welcome: Media[]; members: Person[]; albums: Album[]; albumsReady?: boolean; events: CircleEvent[]; eventsReady?: boolean }
type EventStatus = 'pending' | 'approved' | 'rejected'
type CircleEvent = { id: string; title: string; date: string; time?: string; category: string; notes?: string; status: EventStatus; authorId: string; author?: Person; createdAt: string }
/** One thing drawn on the calendar: either a member's birthday (derived from profiles) or a stored event. */
type CalItem = { key: string; kind: 'birthday' | 'event'; date: string; time?: string; title: string; category: string; notes?: string; person?: Person; author?: Person; event?: CircleEvent; status: EventStatus }
const HERO_PHOTO: Media = { id: 'hero', url: 'https://images.unsplash.com/photo-1511632765486-a01980e01a18?w=1400&q=85', alt: 'Friends watching the sun set over the ocean' }
const goLogin = () => window.location.assign('/login')
const empty: Data = { user: null, welcome: [], members: [], albums: [], events: [] }
/** The server accepts at most this many memory ids per album request, so bigger selections are sent in several requests. */
const ID_CHUNK = 200
const VIEW_SLUG: Record<string, string> = { Home: '', Memories: 'memories', 'Group chat': 'group-chat', Calendar: 'calendar', Members: 'members' }
const viewFromHash = () => (typeof window === 'undefined' ? 'Home' : Object.keys(VIEW_SLUG).find(v => VIEW_SLUG[v] && `#${VIEW_SLUG[v]}` === window.location.hash) ?? 'Home')
const NAV: { name: string; icon: IconName }[] = [{ name: 'Home', icon: 'home' }, { name: 'Memories', icon: 'photo' }, { name: 'Group chat', icon: 'chat' }, { name: 'Calendar', icon: 'calendar' }, { name: 'Members', icon: 'users' }]


// ---- Calendar helpers
const EVENT_CATEGORIES = ['Hangout', 'Birthday', 'Celebration', 'Trip', 'Reminder', 'Other']
const CATEGORY_CHIP: Record<string, string> = {
  Birthday: 'bg-[#fae7dd] text-[#934632]', Hangout: 'bg-[#e4efd9] text-[#3f5a2f]', Celebration: 'bg-[#fbefd9] text-[#8a5a14]',
  Trip: 'bg-[#dfeaf2] text-[#2f5570]', Reminder: 'bg-[#ece6f3] text-[#5b4377]', Other: 'bg-[#eceae4] text-[#5c5f55]',
}
const CATEGORY_DOT: Record<string, string> = {
  Birthday: 'bg-[#d9715c]', Hangout: 'bg-[#6c8656]', Celebration: 'bg-[#d79a2b]', Trip: 'bg-[#4f86ad]', Reminder: 'bg-[#8a6bb0]', Other: 'bg-[#8b8f82]',
}
const PENDING_CHIP = 'border border-dashed border-[#d9b878] bg-[#fdf6e7] text-[#8a5a14]'
const DECLINED_CHIP = 'bg-[#f7dfd8] text-[#9a3b28]'
const pad = (n: number) => String(n).padStart(2, '0')
const toKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const fmtDay = (key: string, opts: Intl.DateTimeFormatOptions) => new Date(`${key}T00:00:00Z`).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' })
const fmtTime = (t: string) => new Date(`1970-01-01T${t}`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const chipClass = (item: CalItem) => item.status === 'pending' ? PENDING_CHIP : item.status === 'rejected' ? DECLINED_CHIP : CATEGORY_CHIP[item.category] ?? CATEGORY_CHIP.Other
const dotClass = (item: CalItem) => item.status === 'pending' ? 'bg-[#d9b878]' : CATEGORY_DOT[item.category] ?? CATEGORY_DOT.Other
/** A member's birthday in a given year (Feb 29 birthdays fall on Feb 28 in non-leap years). */
function birthdayKey(birthday: string, year: number) {
  const [, m, d] = birthday.split('-').map(Number)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return `${year}-${pad(m)}-${pad(m === 2 && d === 29 && !leap ? 28 : d)}`
}
function birthdayItem(person: Person, date: string): CalItem {
  return { key: `birthday-${person.id}-${date}`, kind: 'birthday', date, title: `${person.name}’s birthday`, category: 'Birthday', notes: `Let’s make ${person.name.split(' ')[0]}’s day a special one.`, person, status: 'approved' }
}
const compareItems = (a: CalItem, b: CalItem) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title)

/** Grid classes per gallery icon size. Module scope so it's initialized before any render calls Grid(). */
const GRID: Record<ViewSize, string> = {
  small: 'grid grid-cols-4 gap-1.5 sm:grid-cols-6 xl:grid-cols-7 2xl:grid-cols-9',
  medium: 'grid grid-cols-2 gap-3 sm:grid-cols-3',
  large: 'grid gap-5 sm:grid-cols-2',
}

export default function Circle() {
  const [data, setData] = useState<Data>(empty)
  const [view, setView] = useState(viewFromHash)
  const [chatJumpId, setChatJumpId] = useState<string | null>(null)
  const [tab, setTab] = useState('All')
  const [query, setQuery] = useState('')
  const [modal, setModal] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<{ file: File; description: string; date: string }[]>([])
  const [month, setMonth] = useState(new Date().getMonth())
  const [year, setYear] = useState(new Date().getFullYear())
  const [selectedDay, setSelectedDay] = useState(() => toKey(new Date()))
  const [evTitle, setEvTitle] = useState('')
  const [evDate, setEvDate] = useState('')
  const [evTime, setEvTime] = useState('')
  const [evCategory, setEvCategory] = useState('Hangout')
  const [evNotes, setEvNotes] = useState('')
  const [reviewing, setReviewing] = useState<string | null>(null)
  // The viewer remembers which list it was opened from (a tab's results or one album), so ‹ › stay inside that list.
  const [lightbox, setLightbox] = useState<{ source: 'feed' | 'album'; id: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  // Gallery: icon size and sort order are remembered in this browser; the selection lives only while you are on the same list.
  const [size, setSize] = useStoredChoice<ViewSize>('circle:view-size', 'large', ['small', 'medium', 'large'])
  const [sort, setSort] = useStoredChoice<MemorySort>('circle:sort', 'added_desc', SORTS.map(s => s.value))
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const lastPicked = useRef<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [openAlbumId, setOpenAlbumId] = useState<string | null>(null)
  const [openUploaderId, setOpenUploaderId] = useState<string | null>(null)
  const [uploaderCounts, setUploaderCounts] = useState<Record<string, number> | null>(null)
  const [albumTitle, setAlbumTitle] = useState('')
  const [albumDesc, setAlbumDesc] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const menuBtn = useRef<HTMLButtonElement>(null)
  const drawerRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => { setModal(null); setLightbox(null) }, [])
  // The "shell" (profile, members, albums, events) is small and re-read every few seconds. Memories are NOT part of it: they are
  // loaded page by page by the feeds below, so the number of photos never changes how much each refresh downloads.
  const loadShell = useCallback(async () => {
    try { const res = await fetch('/circle-api'); if (!res.ok) return; const json: Data = await res.json(); if (!json.user) { window.location.replace('/login'); return } setData(json) } catch { setNotice('Connection interrupted. Please try again.') }
  }, [])
  const feedsRefresh = useRef<() => Promise<void>>(async () => {})
  /** Re-reads the shell and the newest page of every memory list that is on screen (call after anything that changes them). */
  const refresh = useCallback(async () => { await Promise.all([loadShell(), feedsRefresh.current()]) }, [loadShell])
  useEffect(() => { void loadShell(); const timer = setInterval(loadShell, 7000); return () => clearInterval(timer) }, [loadShell])
  // ---- Memory lists (unlimited, loaded one page at a time)
  const showAlbums = view === 'Memories' && tab === 'Albums'
  const showUploaders = view === 'Memories' && tab === 'By Uploader'
  // On "By Uploader" the member cards come first; the memory list only loads once a member is opened (and is filtered by the server).
  const uploaderList = showUploaders && !openUploaderId
  const [search, setSearch] = useState('')
  useEffect(() => { const timer = setTimeout(() => setSearch(query.trim()), 300); return () => clearTimeout(timer) }, [query])
  const feed = useMemoryFeed({ enabled: !!data.user && (view === 'Home' || view === 'Memories') && !showAlbums && !uploaderList, author: showUploaders ? openUploaderId : null, type: tab === 'Videos' ? 'video' : tab === 'Photos' ? 'photo' : undefined, q: search, sort })
  const albumFeed = useMemoryFeed({ enabled: !!data.user && showAlbums && !!openAlbumId, album: openAlbumId, sort })
  const pickFeed = useMemoryFeed({ enabled: !!data.user && (modal === 'album' || modal === 'album-add') })
  // The list being shown in the grid, and which of its memories are selected (ids that left the list are ignored).
  const gridFeed = showAlbums && openAlbumId ? albumFeed : feed
  const selectedItems = gridFeed.items.filter(m => selected.has(String(m.id)))
  useEffect(() => { setSelected(new Set()); setSelecting(false); lastPicked.current = null }, [view, tab, search, sort, openAlbumId, openUploaderId])
  // Per-member memory counts for the "By Uploader" cards (counted by the server, so they cover every memory, not just the loaded ones).
  useEffect(() => {
    if (!data.user || !uploaderList) return
    let cancelled = false
    const load = () => fetch('/circle-api?uploaders=1').then(res => (res.ok ? res.json() : null)).then(json => { if (!cancelled && json?.uploaders) setUploaderCounts(Object.fromEntries((json.uploaders as { id: string; count: number }[]).map(u => [u.id, u.count]))) }).catch(() => {})
    void load()
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, 7000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [data.user, uploaderList])
  useEffect(() => { feedsRefresh.current = async () => { await Promise.all([feed.refresh(), albumFeed.refresh(), pickFeed.refresh()]) } })
  // Which memories an album already holds (ids only), so the "add to album" picker can leave them out however many there are.
  const [inAlbum, setInAlbum] = useState<Set<string>>(new Set())
  useEffect(() => {
    setInAlbum(new Set())
    if (modal !== 'album-add' || !openAlbumId) return
    let cancelled = false
    fetch(`/circle-api?albumIds=${encodeURIComponent(openAlbumId)}`).then(res => (res.ok ? res.json() : null)).then(json => { if (!cancelled && json?.ids) setInAlbum(new Set<string>(json.ids)) }).catch(() => {})
    return () => { cancelled = true }
  }, [modal, openAlbumId])
  // Live group chat (messages, reactions, polls, presence) shared by the home preview, the nav badge and the full view.
  const chat = useChat(data.user, {
    active: view === 'Group chat',
    onMention: message => {
      if (view === 'Group chat' && document.visibilityState === 'visible') return
      const who = data.members.find(p => String(p.id) === message.authorId)?.name ?? 'A friend'
      setNotice(message.everyone ? `${who} mentioned everyone in the group chat.` : `${who} mentioned you in the group chat.`)
    },
  })
  // Keep the address bar in step with the view, so the browser Back button returns from the chat to where you were.
  useEffect(() => {
    const want = VIEW_SLUG[view] ? `#${VIEW_SLUG[view]}` : ''
    if (window.location.hash !== want) window.history.pushState(null, '', `${window.location.pathname}${window.location.search}${want}`)
  }, [view])
  useEffect(() => {
    const onPop = () => { setView(viewFromHash()); setOpenAlbumId(null); setOpenUploaderId(null); setMenuOpen(false) }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  useEffect(() => { if (view !== 'Group chat') window.scrollTo({ top: 0 }) }, [view])
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 6500); return () => clearTimeout(timer) }, [notice])
  // Mobile hamburger drawer: Esc closes, focus is trapped, page scroll is locked, and it closes if the window grows to desktop width.
  useEffect(() => {
    if (!menuOpen) return
    const drawer = drawerRef.current
    const opener = menuBtn.current
    drawer?.querySelector<HTMLElement>('button')?.focus()
    const wide = window.matchMedia('(min-width: 1024px)')
    const onWide = () => { if (wide.matches) setMenuOpen(false) }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') { setMenuOpen(false); return }
      if (e.key !== 'Tab') return
      const nodes = drawer?.querySelectorAll<HTMLElement>('button,input,a')
      if (!nodes?.length) return
      const first = nodes[0], last = nodes[nodes.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', key); wide.addEventListener('change', onWide)
    return () => { document.body.style.overflow = overflow; document.removeEventListener('keydown', key); wide.removeEventListener('change', onWide); opener?.focus() }
  }, [menuOpen])
  function goTo(name: string) { setView(name); setMenuOpen(false); setOpenAlbumId(null); setOpenUploaderId(null); if (name !== 'Memories' && (tab === 'Albums' || tab === 'By Uploader')) setTab('All') }
  async function signOut() { const out = new FormData(); out.set('action', 'logout'); await fetch('/auth-api', { method: 'POST', body: out }); window.location.assign('/login') }
  async function albumRequest(kind: string, fields: Record<string, string>, ids: string[] = []) {
    const send = (k: string, f: Record<string, string>, part: string[]) => {
      const form = new FormData(); form.set('action', k)
      Object.entries(f).forEach(([key, value]) => form.set(key, value))
      part.forEach(id => form.append('memory', id))
      return mutate(form)
    }
    const result = await send(kind, fields, ids.slice(0, ID_CHUNK))
    const albumId = kind === 'create_album' ? result.id : fields.album
    for (let i = ID_CHUNK; albumId && i < ids.length; i += ID_CHUNK) await send('album_add', { album: albumId }, ids.slice(i, i + ID_CHUNK))
    return kind === 'album_add' && ids.length > ID_CHUNK ? { ...result, message: `Added ${ids.length} memories to the album.` } : result
  }
  function openCreateAlbum() {
    if (!data.user) { goLogin(); return }
    setAlbumTitle(''); setAlbumDesc(''); setPicked([]); setModal('album')
  }
  async function createAlbum() {
    if (!data.user) { goLogin(); return }
    setBusy(true)
    try {
      const result = await albumRequest('create_album', { title: albumTitle, description: albumDesc }, picked)
      setNotice(result.message || 'Album created.')
      close(); setPicked([]); setAlbumTitle(''); setAlbumDesc('')
      setView('Memories'); setTab('Albums'); if (result.id) setOpenAlbumId(result.id)
      await refresh()
    } catch (e) { setNotice((e as Error).message) } finally { setBusy(false) }
  }
  async function addToAlbum(albumId: string) {
    setBusy(true)
    try { const result = await albumRequest('album_add', { album: albumId }, picked); setNotice(result.message || 'Added to the album.'); close(); setPicked([]); await refresh() }
    catch (e) { setNotice((e as Error).message) } finally { setBusy(false) }
  }
  async function removeFromAlbum(albumId: string, memoryId: string) {
    try { const result = await albumRequest('album_remove', { album: albumId, memory: memoryId }); setNotice(result.message || 'Removed.'); albumFeed.remove(memoryId); await refresh() }
    catch (e) { setNotice((e as Error).message) }
  }
  const isAlbumCreator = (album: Album) => !!data.user && !!album.authorId && album.authorId === String(data.user.id)
  function openEditAlbum(album: Album) {
    if (!isAlbumCreator(album)) return
    setAlbumTitle(album.title); setAlbumDesc(album.description ?? ''); setModal('album-edit')
  }
  async function saveAlbum(albumId: string) {
    setBusy(true)
    try { const result = await albumRequest('album_update', { album: albumId, title: albumTitle, description: albumDesc }); setNotice(result.message || 'Album updated.'); close(); await refresh() }
    catch (e) { setNotice((e as Error).message) } finally { setBusy(false) }
  }
  async function deleteAlbum(album: Album) {
    if (!window.confirm(`Delete the album “${album.title}”? The memories inside stay in your circle.`)) return
    try { const result = await albumRequest('album_delete', { album: album.id }); setNotice(result.message || 'Album deleted.'); setOpenAlbumId(null); await refresh() }
    catch (e) { setNotice((e as Error).message) }
  }
  function pickMemory(id: string, range = false) {
    setSelecting(true)
    const ids = gridFeed.items.map(m => String(m.id))
    const from = lastPicked.current ? ids.indexOf(lastPicked.current) : -1
    setSelected(old => {
      const next = new Set(old)
      if (range && from >= 0) { const to = ids.indexOf(id); ids.slice(Math.min(from, to), Math.max(from, to) + 1).forEach(x => next.add(x)) }
      else if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    lastPicked.current = id
  }
  const exitSelecting = () => { setSelecting(false); setSelected(new Set()); lastPicked.current = null }
  /** Starts one download per file (browsers don't allow a folder), a moment apart so they aren't blocked as a burst. */
  async function downloadSelected() {
    const picks = selectedItems.filter(m => m.file?.url)
    if (!picks.length) return
    if (picks.length > 1 && !window.confirm(`Download ${picks.length} files? Your browser may ask you to allow multiple downloads.`)) return
    setBulkBusy(true)
    for (const m of picks) {
      const a = document.createElement('a'); a.href = `${m.file!.url}?download=1`; a.download = ''; a.style.display = 'none'
      document.body.appendChild(a); a.click(); a.remove()
      await new Promise(resolve => setTimeout(resolve, 600))
    }
    setBulkBusy(false); setNotice(`Started ${picks.length} ${picks.length === 1 ? 'download' : 'downloads'}.`)
  }
  async function deleteSelected() {
    const mine = selectedItems.filter(ownsMemory)
    if (!mine.length) return
    const others = selectedItems.length - mine.length
    if (!window.confirm(`Delete ${mine.length} ${mine.length === 1 ? 'memory' : 'memories'} from the circle? ${mine.length === 1 ? 'It' : 'They'} will also be removed from any albums, and this can’t be undone.${others ? ` The ${others} you didn’t share will be left alone.` : ''}`)) return
    setBulkBusy(true)
    let deleted = 0
    try {
      for (let i = 0; i < mine.length; i += 100) {
        const form = new FormData(); form.set('action', 'delete_memories')
        mine.slice(i, i + 100).forEach(m => form.append('memory', String(m.id)))
        const result = await mutate(form)
        const gone: string[] = result.deleted ?? []
        deleted += gone.length
        gone.forEach(id => { feed.remove(id); albumFeed.remove(id); pickFeed.remove(id) })
        setSelected(old => { const next = new Set(old); gone.forEach(id => next.delete(id)); return next })
      }
      setNotice(`Deleted ${deleted} ${deleted === 1 ? 'memory' : 'memories'}.`)
      if (deleted === mine.length) exitSelecting()
    } catch (e) { setNotice(`${deleted ? `Deleted ${deleted}, then stopped: ` : ''}${(e as Error).message}`) } finally { setBulkBusy(false); await refresh() }
  }
  const ownsMemory = (memory: Memory) => !!data.user && !!memory.author && String(memory.author.id) === String(data.user.id)
  async function deleteMemory(memory: Memory) {
    if (!ownsMemory(memory)) return
    if (!window.confirm('Delete this from the circle? It will also be removed from any albums, and this can’t be undone.')) return
    setDeleting(true)
    try {
      const form = new FormData(); form.set('action', 'delete_memory'); form.set('memory', String(memory.id))
      const result = await mutate(form)
      const gone = String(memory.id); feed.remove(gone); albumFeed.remove(gone); pickFeed.remove(gone)
      setLightbox(null); setPicked(old => old.filter(id => id !== gone))
      setNotice(result.message || 'Deleted.'); await refresh()
    } catch (e) { setNotice((e as Error).message) } finally { setDeleting(false) }
  }
  const canManage = (album: Album) => !!data.user && (album.author?.id === data.user.id || data.user.role === 'admin')
  async function mutate(form: FormData) {
    const res = await fetch('/circle-api', { method: 'POST', body: form })
    const result = await res.json()
    if (!res.ok) throw new Error(result.error || 'Please try again.')
    return result
  }
  async function action(kind: string, fields: Record<string, string> = {}) {
    if (!data.user) { goLogin(); return }
    const form = new FormData(); form.set('action', kind)
    Object.entries(fields).forEach(([key, value]) => form.set(key, value))
    try { await mutate(form); await refresh(); return true } catch (e) { setNotice((e as Error).message); return false }
  }
  async function submit(form: FormData, kind: string) {
    setBusy(true); form.set('action', kind)
    try {
      const result = await mutate(form)
      setNotice(result.message || 'Profile updated.')
      close(); await refresh()
    } catch (e) { setNotice((e as Error).message) } finally { setBusy(false) }
  }
  async function changePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    if (form.get('newPassword') !== form.get('confirmPassword')) { setNotice('The new passwords don’t match.'); return }
    form.set('action', 'change_password')
    setBusy(true)
    try { const result = await mutate(form); close(); setNotice(result.message || 'Password changed.') }
    catch (err) { setNotice((err as Error).message) } finally { setBusy(false) }
  }
  // Lightbox navigation: ids that still exist, the current position, and the neighbours.
  // The viewer steps through whichever list it was opened from (the feed or one album), including pages loaded since it opened.
  const lightFeed: MemoryFeed = lightbox?.source === 'album' ? albumFeed : feed
  const viewerIds = lightbox ? lightFeed.items.map(m => String(m.id)) : []
  const viewerIndex = lightbox ? viewerIds.indexOf(lightbox.id) : -1
  const viewerMemory = viewerIndex >= 0 ? lightFeed.items[viewerIndex] : undefined
  const viewerGo = (delta: number) => { const id = viewerIds[viewerIndex + delta]; return id && lightbox ? () => setLightbox({ source: lightbox.source, id }) : undefined }
  const viewerPreload = [-1, 1].map(d => lightFeed.items[viewerIndex + d]?.file).filter(f => f?.url && !f.mimeType?.startsWith('video')).map(f => f!.url!)
  useEffect(() => { if (lightbox && lightFeed.items.length && !viewerMemory) setLightbox(null) }, [lightbox, viewerMemory, lightFeed.items.length])
  // Near the end of what is loaded, fetch the next page so ‹ › never runs out while there are more memories.
  const viewerNeedsMore = !!lightbox && viewerIndex >= 0 && viewerIndex >= viewerIds.length - 3 && lightFeed.hasMore
  const loadMoreForViewer = lightFeed.loadMore
  useEffect(() => { if (viewerNeedsMore) void loadMoreForViewer() }, [viewerNeedsMore, viewerIds.length, loadMoreForViewer])
  const memories = feed.items // already filtered (search text and Photos/Videos tab) by the server
  // ---- Calendar data
  const myId = data.user ? String(data.user.id) : ''
  const isAdmin = data.user?.role === 'admin'
  const today = toKey(new Date())
  const eventItems: CalItem[] = data.events.map(e => ({ key: `event-${e.id}`, kind: 'event', date: e.date, time: e.time, title: e.title, category: e.category, notes: e.notes, author: e.author, event: e, status: e.status }))
  // On the shared calendar: approved events, plus your own pending ones (clearly labelled). Declined ones are never drawn there.
  const calendarEvents = eventItems.filter(i => i.status === 'approved' || (i.status === 'pending' && i.event?.authorId === myId))
  const itemsOn = (key: string): CalItem[] => [
    ...data.members.filter(p => birthdayKey(p.birthday, Number(key.slice(0, 4))) === key).map(p => birthdayItem(p, key)),
    ...calendarEvents.filter(i => i.date === key),
  ].sort(compareItems)
  const horizon = toKey(new Date(Date.now() + 90 * 86400000))
  const upcomingItems: CalItem[] = [
    ...data.members.flatMap(p => {
      const y = Number(today.slice(0, 4))
      const next = [birthdayKey(p.birthday, y), birthdayKey(p.birthday, y + 1)].find(k => k >= today)
      return next && next <= horizon ? [birthdayItem(p, next)] : []
    }),
    ...eventItems.filter(i => i.status === 'approved' && i.date >= today && i.date <= horizon),
  ].sort(compareItems)
  const pendingQueue = isAdmin ? data.events.filter(e => e.status === 'pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : []
  const mySubmissions = data.events.filter(e => e.authorId === myId && e.status !== 'approved').sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  function openEventModal(date?: string) {
    if (!data.user) { goLogin(); return }
    setEvTitle(''); setEvDate(date ?? selectedDay); setEvTime(''); setEvCategory('Hangout'); setEvNotes(''); setModal('event')
  }
  async function submitEvent(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData()
    form.set('action', 'create_event'); form.set('title', evTitle); form.set('date', evDate); form.set('time', evTime); form.set('category', evCategory); form.set('notes', evNotes)
    setBusy(true)
    try {
      const result = await mutate(form)
      close(); setNotice(result.message || 'Event submitted.')
      // Jump to the new event's day so the person sees it straight away.
      const [y, m] = evDate.split('-').map(Number)
      setYear(y); setMonth(m - 1); setSelectedDay(evDate)
      await refresh()
    } catch (err) { setNotice((err as Error).message) } finally { setBusy(false) }
  }
  async function reviewEvent(event: CircleEvent, decision: 'approve' | 'reject') {
    setReviewing(event.id)
    try {
      const form = new FormData(); form.set('action', 'review_event'); form.set('event', event.id); form.set('decision', decision)
      const result = await mutate(form)
      setNotice(result.message || 'Done.')
    } catch (err) { setNotice((err as Error).message) } finally { setReviewing(null); await refresh() }
  }
  async function removeEvent(event: CircleEvent) {
    const question = event.status === 'pending' ? `Cancel your request for “${event.title}”?` : event.status === 'rejected' ? '' : `Remove “${event.title}” from the calendar for everyone?`
    if (question && !window.confirm(question)) return
    setReviewing(event.id)
    try {
      const form = new FormData(); form.set('action', 'delete_event'); form.set('event', event.id)
      const result = await mutate(form)
      setNotice(result.message || 'Event removed.')
    } catch (err) { setNotice((err as Error).message) } finally { setReviewing(null); await refresh() }
  }
  function addFiles(list: FileList | null) {
    if (!list) return
    setFiles(old => [...old, ...Array.from(list).filter(f => /^(image|video)\//.test(f.type)).map(file => ({ file, description: '', date: new Date().toISOString().slice(0, 10) }))])
  }
  async function uploadAll() {
    if (!data.user) { goLogin(); return }
    setBusy(true)
    try {
      for (const entry of [...files]) {
        const form = new FormData(); form.set('action', 'upload'); form.set('description', entry.description); form.set('date', entry.date)
        if (needsDirectUpload(entry.file)) form.set('path', await uploadDirect(entry.file, 'memory')); else form.set('file', entry.file)
        await mutate(form); setFiles(old => old.filter(item => item !== entry))
      }
      close(); setNotice('Your memories are now in the circle.'); await refresh()
    } catch (e) { setNotice((e as Error).message) } finally { setBusy(false) }
  }
  return <div className="min-h-screen overflow-x-hidden bg-[#f8f9f6] font-sans text-[#30362f]">
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-[218px] flex-col border-r border-[#e7e9e2] bg-[#fcfcf9] px-5 py-8 lg:flex">
      <a href="/" aria-label="Circle home" className="mb-12 flex items-center gap-2.5 px-3"><span className="h-8 w-8 rounded-full border-[7px] border-[#e9826b]" /><span className="font-heading text-[30px] font-extrabold tracking-[-1.5px]">circle<span className="text-[#d56852]">.</span></span></a>
      <p className="mb-4 px-4 text-xs font-semibold tracking-[1.7px] text-[#73776d]">YOUR LITTLE WORLD</p>
      <nav className="space-y-2">{(['Home', 'Memories', 'Group chat', 'Calendar', 'Members'] as const).map((name, i) => <button key={name} onClick={() => goTo(name)} aria-current={view === name ? 'page' : undefined} className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-4 text-sm ${view === name ? 'bg-[#f9e6df] font-semibold text-[#a54432]' : 'text-[#646b60] hover:bg-[#eef0e9]'}`}><Icon name={(['home', 'photo', 'chat', 'calendar', 'users'] as IconName[])[i]} />{name}{name === 'Group chat' && chat.unreadCount > 0 && view !== 'Group chat' && <span aria-label={`${chat.unreadCount} unread ${chat.unreadCount === 1 ? 'message' : 'messages'}${chat.mentionCount ? `, ${chat.mentionCount} mentioning you` : ''}`} className={`ml-auto rounded-md px-1.5 text-xs ${chat.mentionCount ? 'bg-[#e0a21c] font-bold text-[#3d2a00]' : 'bg-[#d9715c] text-white'}`}>{chat.mentionCount ? `@${chat.unreadCount}` : chat.unreadCount > 99 ? '99+' : chat.unreadCount}</span>}{name === 'Calendar' && pendingQueue.length > 0 && <span aria-label={`${pendingQueue.length} events awaiting approval`} className="ml-auto rounded-md bg-[#d9715c] px-1.5 text-xs text-white">{pendingQueue.length}</span>}</button>)}</nav>
      <div className="mt-auto"><div className="mb-7 rounded-2xl bg-[#eef1e8] p-4"><span className="mb-3 flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#657956]"><Icon name="lock" /></span><p className="text-sm font-semibold">Just us. Always.</p><p className="mt-2 text-sm leading-relaxed text-[#626b5d]">A private corner for your favorite people.</p><div className="mt-3 flex items-center gap-1.5 text-xs font-medium text-[#567047]"><span className="h-1.5 w-1.5 rounded-full bg-[#6c8656]" />Invite-only circle</div></div><button onClick={() => setModal('settings')} className="flex min-h-11 w-full items-center gap-3 px-4 text-sm text-[#61695e]"><Icon name="settings" />Settings</button><div className="mt-4 border-t border-[#e5e8df] pt-5"><button onClick={() => setModal('settings')} className="flex min-h-11 w-full items-center gap-3"><Avatar person={data.user} /><span className="min-w-0 text-left"><span className="block truncate text-sm font-semibold">{data.user?.name || 'Welcome, friend'}</span><span className="text-xs text-[#70776a]">{data.user ? 'Your personal space' : 'Come on in'}</span></span><Icon name="chevron" className="ml-auto h-4 w-4" /></button></div></div>
    </aside>
    <div className="lg:ml-[218px]">
      <header className="sticky top-0 z-20 flex min-h-[91px] items-center justify-between gap-4 border-b border-[#e7e9e2] bg-[#fcfcf9] px-5 md:px-9 lg:static">
        <div className="flex min-w-0 items-center gap-3"><button ref={menuBtn} type="button" aria-label="Open menu" aria-expanded={menuOpen} aria-controls="mobile-nav" onClick={() => setMenuOpen(true)} className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[#e4e7de] bg-white lg:hidden"><Icon name="menu" /></button><div className="min-w-0"><p className="text-sm text-[#6b7465]">A little closer, every day.</p><p className="mt-1 font-heading text-base font-bold">{view === 'Home' ? 'Our happy place' : view}</p></div></div><div className="flex items-center gap-3 md:gap-5"><div className="hidden items-center gap-2 rounded-full border border-[#e4e7de] bg-white px-4 md:flex"><Icon name="search" className="h-4 w-4 text-[#6a7363]" /><input aria-label="Search memories" value={query} onChange={e => { setQuery(e.target.value); if (view !== 'Home') setView('Memories') }} className="min-h-10 w-40 bg-transparent text-sm outline-none" placeholder="Find a memory..." /></div><button className="relative flex h-11 w-11 items-center justify-center rounded-full border border-[#e4e7de]" aria-label="Notifications" onClick={() => { if (chat.mentionCount > 0) { setNotice(`You were mentioned ${chat.mentionCount === 1 ? 'once' : `${chat.mentionCount} times`} in the group chat.`); setView('Group chat') } else if (chat.unreadCount > 0) { setNotice(`${chat.unreadCount} new ${chat.unreadCount === 1 ? 'message' : 'messages'} in the group chat.`); setView('Group chat') } else if (isAdmin && pendingQueue.length) { setNotice(`${pendingQueue.length} ${pendingQueue.length === 1 ? 'event is' : 'events are'} waiting for your approval.`); setView('Calendar') } else setNotice(data.user ? 'You’re all caught up. New memories, events and birthdays will appear here.' : 'Join Circle to keep up with your friends.') }}><Icon name="bell" />{(chat.mentionCount > 0 || chat.unreadCount > 0) && <span aria-hidden="true" className={`absolute right-2.5 top-2.5 h-2.5 w-2.5 rounded-full border-2 border-white ${chat.mentionCount ? 'bg-[#e0a21c]' : 'bg-[#d9715c]'}`} />}</button><button onClick={() => setModal('settings')} aria-label="Your account"><Avatar person={data.user} /></button></div>
      </header>
      <main className="mx-auto max-w-[1600px] p-5 md:p-8 lg:p-9">
        {view !== 'Group chat' && <div className="mb-7 flex flex-wrap items-center justify-between gap-4"><div><div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[1.5px] text-[#727b69]"><span className="h-1.5 w-1.5 rounded-full bg-[#d3785e]" />Our people. Our stories.</div><h1 className="font-heading text-3xl font-bold tracking-[-1.1px] md:text-[34px]">{view === 'Home' ? <>Life’s better in our circle<span className="text-[#dd806a]">.</span></> : view === 'Memories' ? 'The moments we keep.' : view === 'Group chat' ? 'The conversation never ends.' : view === 'Calendar' ? 'Good days to remember.' : 'Your favorite people.'}</h1><p className="mt-2 text-sm text-[#6f7768]">{view === 'Home' ? 'The big adventures, the little moments, and everything in between.' : 'A little space for everything that brings us together.'}</p></div>{view === 'Calendar' ? <button className={button} onClick={() => openEventModal()}><Icon name="plus" />{isAdmin ? 'Add event' : 'Propose event'}</button> : <button className={button} onClick={() => setModal('upload')}><Icon name="plus" />Share a memory</button>}</div>}
        <div className={`grid min-w-0 gap-7 ${view === 'Home' || view === 'Memories' ? 'xl:grid-cols-[minmax(0,1fr)_306px]' : view === 'Calendar' ? 'xl:grid-cols-[minmax(0,1fr)_380px]' : ''}`}>
          <section className="min-w-0">
            {view === 'Home' && <div className="relative mb-7 min-h-[300px] overflow-hidden rounded-[22px] bg-[#435a4c] md:min-h-[340px]">
              <div className="absolute inset-0">
                <Photo media={HERO_PHOTO} className="h-full w-full" eager />
              </div>
              <div className="absolute inset-0 bg-gradient-to-r from-[#182e29]/85 via-[#1b3028]/40 to-transparent" />
              <div className="relative flex min-h-[340px] max-w-md flex-col items-start justify-center p-7 text-white md:p-9"><span className="mb-5 flex items-center gap-2 rounded-full border border-white/50 bg-[#20392c]/50 px-3 py-1.5 text-xs font-medium"><Icon name="heart" className="h-3.5 w-3.5" />Made of moments like these</span><h2 className="font-heading text-[34px] font-semibold leading-[1.23] tracking-[-1px]">Same people.<br />A thousand stories.</h2><p className="mt-3 max-w-[270px] text-sm leading-relaxed text-white">Some things are too good to disappear in a camera roll.</p><button onClick={() => setModal('upload')} className="mt-6 inline-flex min-h-11 items-center gap-3 rounded-xl bg-white px-4 text-sm font-semibold text-[#394535]">{data.user ? 'Add your next chapter' : 'Make yourself at home'}<Icon name="arrow" className="h-4 w-4" /></button></div>
              <span className="absolute bottom-5 right-5 hidden rounded-full bg-[#23382d]/75 px-3 py-1.5 text-xs text-white md:block">A place for all of us</span>
            </div>}
            {(view === 'Home' || view === 'Memories') && <>
              <div className="mb-5 flex items-center justify-between"><h2 className="font-heading text-xl font-bold tracking-tight">Fresh from the circle <span className="ml-1 text-sm font-normal text-[#747c6d]">{feed.total ? feed.total : ''}</span></h2><button className="flex min-h-11 items-center gap-1 text-sm text-[#65715c]" onClick={() => { setTab(tab === 'Photos' ? 'All' : 'Photos') }}><Icon name="grid" className="h-4 w-4" /><span className="hidden sm:inline">Gallery view</span></button></div>
              <MemoryTabs tabs={view === 'Memories' ? ['All', 'Photos', 'Videos', 'Albums', 'By Uploader'] : ['All', 'Photos', 'Videos']} tab={tab} onTab={t => { setTab(t); setOpenAlbumId(null); setOpenUploaderId(null) }} right={tabActions()} />
              {showAlbums ? Albums() : showUploaders ? Uploaders() : memories.length ? <>{Controls()}{Grid(memories, 'feed')}<LoadMore feed={feed} /></> : data.user && !feed.loaded ? <p role="status" className="rounded-xl bg-[#f5f7f0] p-4 text-sm text-[#68775b]">Loading memories…</p> : data.user ? <div className="rounded-2xl border border-dashed border-[#ccd4c1] bg-white px-5 py-12 text-center"><Icon name="photo" className="mx-auto mb-3 h-8 w-8 text-[#788b67]" /><h3 className="font-heading text-lg font-bold">{query ? 'No matching memories' : 'Every circle starts with a moment.'}</h3><p className="mb-5 mt-2 text-sm text-[#6b7463]">Share the first photo. You’ll be glad you kept it.</p><button className={button} onClick={() => setModal('upload')}>Share your first memory</button></div> : <div className="grid gap-5 sm:grid-cols-2">{data.welcome.slice(1, 3).map((media, i) => <div key={media.id} className="overflow-hidden rounded-2xl border border-[#e3e7dc] bg-white"><Photo media={media} className="h-[215px] w-full" /><div className="p-4"><p className="font-heading text-base font-bold">{i === 0 ? 'For the spontaneous weekends' : 'And the everyday kind of magic'}</p><p className="mt-1.5 text-sm text-[#6d7566]">{i === 0 ? 'The best plans aren’t always planned.' : 'Not perfect. Just perfectly us.'}</p><button onClick={() => setModal('register')} className="mt-3 flex min-h-11 items-center gap-2 text-sm font-medium text-[#a54c37]">Start making memories<Icon name="arrow" className="h-4 w-4" /></button></div></div>)}</div>}
              {!data.user && <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e1e5d8] bg-[#f0f3e9] p-5"><div><p className="text-sm font-semibold">Your people are one invitation away.</p><p className="mt-1 text-sm text-[#66725b]">Join the circle to share, chat, and stay close.</p></div><button onClick={() => setModal('register')} className="min-h-11 text-sm font-semibold text-[#9e4b38]">Join our circle →</button></div>}
            </>}
            {view === 'Calendar' && <div className="rounded-2xl border border-[#e2e6d9] bg-white p-3 sm:p-5 md:p-7">
              {isAdmin && pendingQueue.length > 0 && <button type="button" onClick={() => document.getElementById('pending-approvals')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="mb-5 flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-[#ecd2a3] bg-[#fdf6e7] px-4 text-left text-sm font-semibold text-[#7c5410]"><span>{pendingQueue.length} {pendingQueue.length === 1 ? 'event is' : 'events are'} waiting for your approval</span><span className="text-xs underline">Review</span></button>}
              {data.eventsReady === false && <p role="alert" className="mb-5 rounded-xl bg-[#f7dfd8] p-3 text-sm text-[#7e2f20]">Events need a one-time database update (apply supabase/migrations/20260104000000_events.sql). Birthdays still show below.</p>}
              <div className="mb-4 flex items-center justify-between gap-2"><button aria-label="Previous month" className="h-11 w-11" onClick={() => { if (month === 0) { setMonth(11); setYear(year - 1) } else setMonth(month - 1) }}>←</button><div className="flex min-w-0 items-center gap-3"><h2 className="truncate font-heading text-lg font-bold sm:text-xl">{new Date(year, month).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2><button type="button" onClick={() => { const now = new Date(); setMonth(now.getMonth()); setYear(now.getFullYear()); setSelectedDay(toKey(now)) }} className="min-h-9 rounded-full border border-[#e4e7de] px-3 text-xs font-semibold text-[#5d6a52] hover:bg-[#eef0e9]">Today</button></div><button aria-label="Next month" className="h-11 w-11" onClick={() => { if (month === 11) { setMonth(0); setYear(year + 1) } else setMonth(month + 1) }}>→</button></div>
              <div className="mb-4 flex flex-wrap items-center gap-2 text-xs"><span className={`rounded-full px-2.5 py-0.5 font-semibold ${CATEGORY_CHIP.Birthday}`}>Birthday</span><span className={`rounded-full px-2.5 py-0.5 font-semibold ${CATEGORY_CHIP.Hangout}`}>Approved event</span><span className={`rounded-full px-2.5 py-0.5 font-semibold ${PENDING_CHIP}`}>Pending approval (only you and the admin see it)</span></div>
              <div className="grid grid-cols-7">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => <div key={day} className="py-2 text-center text-xs font-medium text-[#6d7664]">{day}</div>)}{Array.from({ length: new Date(year, month, 1).getDay() }, (_, i) => <div key={`blank${i}`} />)}{Array.from({ length: new Date(year, month + 1, 0).getDate() }, (_, i) => {
                const day = i + 1, key = `${year}-${pad(month + 1)}-${pad(day)}`, items = itemsOn(key), selected = key === selectedDay
                return <button key={key} type="button" aria-pressed={selected} aria-label={`${fmtDay(key, { weekday: 'long', month: 'long', day: 'numeric' })}${key === today ? ', today' : ''}${items.length ? `, ${items.length} ${items.length === 1 ? 'item' : 'items'}: ${items.map(it => it.title).join(', ')}` : ''}`} onClick={() => setSelectedDay(key)} className={`min-h-16 min-w-0 border-t border-[#edf0e6] p-1 text-left align-top text-sm transition hover:bg-[#f7f9f2] sm:min-h-24 sm:p-2 ${selected ? 'bg-[#fdf3ee] ring-2 ring-inset ring-[#df705a]' : ''}`}>
                  <span className={`inline-flex h-7 w-7 items-center justify-center rounded-full ${key === today ? 'bg-[#df705a] font-semibold text-white' : ''}`}>{day}</span>
                  <span className="mt-1 hidden space-y-1 sm:block">{items.slice(0, 2).map(it => <span key={it.key} className={`block truncate rounded px-1.5 py-0.5 text-xs ${chipClass(it)}`}>{it.title}</span>)}{items.length > 2 && <span className="block px-1 text-xs text-[#6d7664]">+{items.length - 2} more</span>}</span>
                  <span className="mt-1 flex flex-wrap gap-0.5 sm:hidden">{items.slice(0, 4).map(it => <span key={it.key} className={`h-1.5 w-1.5 rounded-full ${dotClass(it)}`} />)}</span>
                </button>
              })}</div>{!data.user && <p className="mt-5 text-sm text-[#727a6a]">Sign in to see your circle’s birthdays and events. Only approved members appear here.</p>}</div>}
            {view === 'Members' && <div className="grid gap-4 md:grid-cols-3">{data.members.map(p => <div key={p.id} className="rounded-2xl border border-[#e2e6d9] bg-white p-6"><Avatar person={p} /><h2 className="mt-4 font-heading text-lg font-bold">{p.name}</h2><p className="text-sm text-[#6c7562]">@{p.username}</p><p className="mt-4 text-sm">Birthday · {new Date(p.birthday).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' })}</p></div>)}{!data.members.length && <div className="col-span-full rounded-2xl border border-[#e2e6d9] bg-white p-10 text-center"><Icon name="users" className="mx-auto mb-4 h-9 w-9" /><h2 className="text-xl font-semibold">Good people belong here.</h2><p className="my-3 text-sm text-[#6d7665]">Members are visible after you sign in with an approved account.</p><button className={button} onClick={() => setModal('register')}>Request to join</button></div>}</div>}
            {view === 'Group chat' && (data.user
              ? <GroupChat chat={chat} user={data.user} members={data.members} goTo={goTo} notify={setNotice} jumpToId={chatJumpId} onJumpHandled={() => setChatJumpId(null)} heightClass="h-[calc(100dvh-8.5rem)] md:h-[calc(100dvh-10rem)] lg:h-[calc(100dvh-10.5rem)] min-h-[480px]" />
              : <ChatPreview chat={chat} user={null} members={[]} signedIn={false} onSignIn={() => setModal('login')} onOpen={() => {}} />)}
          </section>
          {(view === 'Home' || view === 'Memories') && <aside className="min-w-0 space-y-6">
            <ChatPreview chat={chat} user={data.user} members={data.members} signedIn={!!data.user} onSignIn={() => setModal('login')} onOpen={id => { setChatJumpId(id ?? null); setView('Group chat') }} />
            <section className="rounded-2xl border border-[#e1e6d9] bg-white p-5"><div className="mb-5 flex items-center justify-between"><h2 className="font-heading text-base font-bold">A little celebration</h2><Icon name="calendar" className="text-[#7b896e]" /></div>{upcomingItems.length ? upcomingItems.slice(0, 3).map(it => <div className="mb-3 flex items-center gap-3" key={it.key}>{it.person ? <Avatar person={it.person} /> : <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${CATEGORY_CHIP[it.category] ?? CATEGORY_CHIP.Other}`}><Icon name="calendar" className="h-4 w-4" /></span>}<div className="min-w-0"><p className="truncate text-sm font-semibold">{it.title}</p><p className="text-xs text-[#6c7662]">{it.date === today ? 'Today' : fmtDay(it.date, { month: 'long', day: 'numeric' })}{it.time ? ` · ${fmtTime(it.time)}` : ''}</p></div></div>) : <div className="rounded-xl bg-[#f9f1e4] p-4"><p className="text-sm font-semibold text-[#7c603b]">Never miss their special day.</p><p className="mt-2 text-sm leading-relaxed text-[#796b55]">Your circle’s birthdays and events, all in one happy place.</p></div>}<button onClick={() => setView('Calendar')} className="mt-3 flex min-h-11 w-full items-center justify-between text-sm font-medium text-[#667957]">Open calendar<Icon name="arrow" className="h-4 w-4" /></button></section>
            <div className="flex items-center justify-center gap-2 px-3 text-center text-xs text-[#737e69]"><Icon name="lock" className="h-3.5 w-3.5" />Private memories. Real connections.</div>
          </aside>}
          {view === 'Calendar' && CalendarSide()}
        </div>
        <footer className="mt-10 flex flex-wrap justify-between gap-3 border-t border-[#e2e6d9] pt-5 text-xs text-[#717b67]"><span>A little corner of the internet, just for us.</span>{data.user?.role === 'admin' && <a href="/admin" className="flex min-h-11 items-center gap-1.5"><Icon name="lock" className="h-3 w-3" />Circle admin</a>}</footer>
      </main>
    </div>
    {menuOpen && <div className="fixed inset-0 z-40 lg:hidden">
      <button type="button" aria-label="Close menu" tabIndex={-1} className="absolute inset-0 bg-[#242321]/40 backdrop-blur-sm" onClick={() => setMenuOpen(false)} />
      <div ref={drawerRef} id="mobile-nav" role="dialog" aria-modal="true" aria-label="Main menu" className="drawer-in absolute inset-y-0 left-0 flex w-[min(300px,86vw)] flex-col overflow-y-auto bg-[#fcfcf9] px-5 py-6 shadow-xl">
        <div className="mb-6 flex items-center justify-between">
          <span className="flex items-center gap-2.5 px-1"><span className="h-7 w-7 rounded-full border-[6px] border-[#e9826b]" /><span className="font-heading text-[26px] font-extrabold tracking-[-1.5px]">circle<span className="text-[#d56852]">.</span></span></span>
          <button type="button" aria-label="Close menu" className="flex h-11 w-11 items-center justify-center rounded-full bg-stone-100" onClick={() => setMenuOpen(false)}><Icon name="close" /></button>
        </div>
        <div className="mb-5 flex items-center gap-2 rounded-full border border-[#e4e7de] bg-white px-4"><Icon name="search" className="h-4 w-4 text-[#6a7363]" /><input aria-label="Search memories" value={query} onChange={e => { setQuery(e.target.value); if (view !== 'Home' && view !== 'Memories') { setView('Memories') } }} onKeyDown={e => { if (e.key === 'Enter') { if (view !== 'Home') setView('Memories'); setMenuOpen(false) } }} className="min-h-11 w-full bg-transparent text-sm outline-none" placeholder="Find a memory..." /></div>
        <p className="mb-3 px-3 text-xs font-semibold tracking-[1.7px] text-[#73776d]">YOUR LITTLE WORLD</p>
        <nav aria-label="Main" className="space-y-1.5">{NAV.map(item => <button key={item.name} type="button" onClick={() => goTo(item.name)} aria-current={view === item.name ? 'page' : undefined} className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-4 text-sm ${view === item.name ? 'bg-[#f9e6df] font-semibold text-[#a54432]' : 'text-[#646b60] hover:bg-[#eef0e9]'}`}><Icon name={item.icon} />{item.name}{item.name === 'Group chat' && chat.unreadCount > 0 && view !== 'Group chat' && <span aria-label={`${chat.unreadCount} unread ${chat.unreadCount === 1 ? 'message' : 'messages'}${chat.mentionCount ? `, ${chat.mentionCount} mentioning you` : ''}`} className={`ml-auto rounded-md px-1.5 text-xs ${chat.mentionCount ? 'bg-[#e0a21c] font-bold text-[#3d2a00]' : 'bg-[#d9715c] text-white'}`}>{chat.mentionCount ? `@${chat.unreadCount}` : chat.unreadCount > 99 ? '99+' : chat.unreadCount}</span>}{item.name === 'Calendar' && pendingQueue.length > 0 && <span aria-label={`${pendingQueue.length} events awaiting approval`} className="ml-auto rounded-md bg-[#d9715c] px-1.5 text-xs text-white">{pendingQueue.length}</span>}</button>)}</nav>
        <div className="mt-auto space-y-1 border-t border-[#e5e8df] pt-5">
          <button type="button" onClick={() => { setMenuOpen(false); setModal('settings') }} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-2 text-left"><Avatar person={data.user} /><span className="min-w-0"><span className="block truncate text-sm font-semibold">{data.user?.name || 'Welcome, friend'}</span><span className="text-xs text-[#70776a]">Settings &amp; profile</span></span></button>
          {data.user?.role === 'admin' && <a href="/admin" className="flex min-h-11 items-center gap-3 rounded-xl px-4 text-sm text-[#61695e]"><Icon name="lock" />Circle admin</a>}
          {data.user && <button type="button" onClick={signOut} className="flex min-h-11 w-full items-center gap-3 rounded-xl px-4 text-sm text-[#a34230]"><Icon name="arrow" />Sign out</button>}
        </div>
      </div>
    </div>}
    {modal === 'album' && <Modal title="New album" close={close}><div className="space-y-4"><label className="block text-sm">Album name<input className={`${input} mt-2`} value={albumTitle} maxLength={80} placeholder="Summer trip, Game nights…" onChange={e => setAlbumTitle(e.target.value)} /></label><label className="block text-sm">Description <span className="text-[#727b69]">(optional)</span><textarea className={`${input} mt-2`} value={albumDesc} maxLength={500} placeholder="What’s this album about?" onChange={e => setAlbumDesc(e.target.value)} /></label><div><p className="mb-2 text-sm">Add memories <span className="text-[#727b69]">({picked.length} selected)</span></p>{renderPicker(pickFeed.items, pickFeed)}</div><button disabled={busy || !albumTitle.trim()} onClick={createAlbum} className={`${button} w-full disabled:cursor-not-allowed disabled:bg-stone-200`}>{busy ? 'Creating…' : picked.length ? `Create album with ${picked.length} ${picked.length === 1 ? 'memory' : 'memories'}` : 'Create album'}</button></div></Modal>}
    {modal === 'album-add' && openAlbumId && (() => { const album = data.albums.find(a => a.id === openAlbumId); if (!album) return null; return <Modal title={`Add to “${album.title}”`} close={close}>{renderPicker(pickFeed.items.filter(m => !inAlbum.has(String(m.id))), pickFeed)}<button disabled={busy || !picked.length} onClick={() => addToAlbum(album.id)} className={`${button} mt-5 w-full disabled:cursor-not-allowed disabled:bg-stone-200`}>{busy ? 'Adding…' : `Add ${picked.length || ''} ${picked.length === 1 ? 'memory' : 'memories'}`}</button></Modal> })()}
    {modal === 'album-edit' && openAlbumId && (() => { const album = data.albums.find(a => a.id === openAlbumId); if (!album || !isAlbumCreator(album)) return null; return <Modal title="Edit album" close={close}><form onSubmit={e => { e.preventDefault(); void saveAlbum(album.id) }} className="space-y-4"><label className="block text-sm">Album name<input className={`${input} mt-2`} value={albumTitle} maxLength={80} required placeholder="Summer trip, Game nights…" onChange={e => setAlbumTitle(e.target.value)} /></label><label className="block text-sm">Description <span className="text-[#727b69]">(optional)</span><textarea className={`${input} mt-2`} rows={4} value={albumDesc} maxLength={500} placeholder="What’s this album about?" onChange={e => setAlbumDesc(e.target.value)} /></label><button disabled={busy || !albumTitle.trim()} className={`${button} w-full disabled:cursor-not-allowed disabled:bg-stone-200`}>{busy ? 'Saving…' : 'Save changes'}</button></form></Modal> })()}
    {modal === 'event' && data.user && <Modal title={isAdmin ? 'Add an event' : 'Propose an event'} close={close}>
      <form onSubmit={submitEvent} className="space-y-4">
        <p className="rounded-xl bg-[#f5f7f0] p-3 text-sm text-[#55604c]">{isAdmin ? 'As the circle admin, your event goes on the calendar straight away.' : 'Your event will show as “Pending approval” until the circle admin approves it. Once approved, everyone in the circle sees it.'}</p>
        <label className="block text-sm">Title<input className={`${input} mt-2`} value={evTitle} maxLength={100} required placeholder="Game night, Beach day…" onChange={e => setEvTitle(e.target.value)} /></label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">Date<input type="date" className={`${input} mt-2`} value={evDate} required onChange={e => setEvDate(e.target.value)} /></label>
          <label className="block text-sm">Time <span className="text-[#727b69]">(optional)</span><input type="time" className={`${input} mt-2`} value={evTime} onChange={e => setEvTime(e.target.value)} /></label>
        </div>
        <label className="block text-sm">Category<select className={`${input} mt-2`} value={evCategory} onChange={e => setEvCategory(e.target.value)}>{EVENT_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</select></label>
        <label className="block text-sm">Notes <span className="text-[#727b69]">(optional)</span><textarea className={`${input} mt-2`} rows={3} value={evNotes} maxLength={500} placeholder="Where, who’s invited, what to bring…" onChange={e => setEvNotes(e.target.value)} /></label>
        <button className={`${button} w-full disabled:cursor-not-allowed disabled:opacity-60`} disabled={busy || !evTitle.trim() || !evDate}>{busy ? 'Sending…' : isAdmin ? 'Add to calendar' : 'Submit for approval'}</button>
      </form>
    </Modal>}
    {notice && <div role="status" className="fixed bottom-5 left-1/2 z-[70] w-[calc(100%-32px)] max-w-lg -translate-x-1/2 rounded-xl bg-[#34432e] px-5 py-4 text-sm text-white shadow-lg">{notice}</div>}
    {modal === 'upload' && <Modal title="Keep this moment." close={close}><div onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); addFiles(e.dataTransfer.files) }} className="rounded-2xl border-2 border-dashed border-[#cdd5c1] bg-[#f5f7f0] p-8 text-center"><Icon name="photo" className="mx-auto mb-3 h-8 w-8 text-[#768c61]" /><p className="text-sm font-semibold">Drop your photos & videos here</p><p className="my-2 text-xs text-[#68775b]">No size limit on photos or videos</p><label className={`${button} mt-2 cursor-pointer`}>Choose files<input type="file" multiple accept="image/*,video/*" className="sr-only" onChange={e => addFiles(e.target.files)} /></label></div><div className="mt-5 space-y-4">{files.map((entry, i) => <div key={`${entry.file.name}${i}`} className="space-y-2 rounded-xl border border-[#e4e8db] p-4"><div className="flex items-center justify-between gap-2"><p className="truncate text-sm font-semibold">{entry.file.name}</p><button className="h-11 w-11 shrink-0" aria-label={`Remove ${entry.file.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>×</button></div><input aria-label={`Description for ${entry.file.name}`} value={entry.description} placeholder="What’s the story behind this one? (optional)" className={input} onChange={e => setFiles(files.map((f, j) => j === i ? { ...f, description: e.target.value } : f))} /><input aria-label={`Date for ${entry.file.name}`} type="date" value={entry.date} className={input} onChange={e => setFiles(files.map((f, j) => j === i ? { ...f, date: e.target.value } : f))} /></div>)}</div><button disabled={busy || !files.length || files.some(f => !f.date)} onClick={uploadAll} className={`${button} mt-5 w-full disabled:cursor-not-allowed disabled:bg-stone-200`}>{busy ? 'Sharing…' : `Share ${files.length || ''} ${files.length === 1 ? 'memory' : 'memories'}`}</button></Modal>}
    {modal === 'settings' && data.user && <Modal title="Your little space." close={close}><div className="mb-5 flex items-center gap-4"><Avatar person={data.user} /><label className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-[#9b4e3a]">Change profile picture<input type="file" accept="image/*" className="sr-only" onChange={async e => { const file = e.target.files?.[0]; if (!file) return; const form = new FormData(); form.set('action', 'avatar'); try { if (needsDirectUpload(file)) form.set('path', await uploadDirect(file, 'avatar')); else form.set('file', file); await mutate(form); await refresh(); setNotice('Profile picture updated.') } catch (err) { setNotice((err as Error).message) } }} /></label></div><form onSubmit={e => { e.preventDefault(); void submit(new FormData(e.currentTarget), 'settings') }} className="space-y-4"><label className="block text-sm">Real name<input className={`${input} mt-2`} name="name" defaultValue={data.user.name} required maxLength={80} /></label><label className="block text-sm">Username<input className={`${input} mt-2`} name="username" defaultValue={data.user.username} required minLength={2} maxLength={40} pattern="[A-Za-z0-9_.\-]+" title="Letters, numbers, dots, dashes and underscores" autoComplete="username" /><span className="mt-1 block text-xs text-[#727b69]">Friends see you as @{data.user.username}. You still sign in with your email.</span></label><label className="block text-sm">A little about you<textarea className={`${input} mt-2`} name="bio" defaultValue={data.user.bio || ''} maxLength={500} /></label><button className={button} disabled={busy}>Save changes</button></form>
      <form onSubmit={changePassword} className="mt-7 space-y-4 border-t border-[#ece9e3] pt-6"><h3 className="font-heading text-base font-bold">Change password</h3>
        <div><label htmlFor="pw-current" className="block text-sm">Current password</label><PasswordInput id="pw-current" name="currentPassword" className={input} wrapperClassName="mt-2" autoComplete="current-password" required /></div>
        <div><label htmlFor="pw-new" className="block text-sm">New password <span className="text-[#727b69]">(at least 8 characters)</span></label><PasswordInput id="pw-new" name="newPassword" className={input} wrapperClassName="mt-2" autoComplete="new-password" minLength={8} required /></div>
        <div><label htmlFor="pw-confirm" className="block text-sm">Confirm new password</label><PasswordInput id="pw-confirm" name="confirmPassword" className={input} wrapperClassName="mt-2" autoComplete="new-password" minLength={8} required /></div>
        <button className={button} disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button></form>
      <button className="mt-5 min-h-11 text-sm text-[#a34230]" onClick={signOut}>Sign out of Circle</button></Modal>}
    {viewerMemory && <Lightbox memory={viewerMemory} close={close} deleting={deleting} position={{ index: viewerIndex, total: lightFeed.total ?? viewerIds.length }} onPrev={viewerGo(-1)} onNext={viewerGo(1)} preload={viewerPreload} onDelete={ownsMemory(viewerMemory) ? () => deleteMemory(viewerMemory) : undefined} />}
  </div>

  function renderEventCard(item: CalItem, opts: { showDate?: boolean; clamp?: boolean } = {}) {
    const ev = item.event
    const canRemove = !!ev && (ev.authorId === myId || isAdmin)
    const when = [opts.showDate ? (item.date === today ? 'Today' : fmtDay(item.date, { weekday: 'short', month: 'long', day: 'numeric' })) : '', item.time ? fmtTime(item.time) : 'All day'].filter(Boolean).join(' · ')
    const creator = item.kind === 'birthday' ? item.person : item.author
    return <li key={item.key} className={`rounded-xl border p-4 ${item.status === 'pending' ? 'border-dashed border-[#d9b878] bg-[#fffbf1]' : item.status === 'rejected' ? 'border-[#efcfc6] bg-[#fdf5f2]' : 'border-[#e8ebe1] bg-white'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${CATEGORY_CHIP[item.category] ?? CATEGORY_CHIP.Other}`}>{item.category}</span>
        {item.status === 'pending' && <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${PENDING_CHIP}`}>Pending approval</span>}
        {item.status === 'rejected' && <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${DECLINED_CHIP}`}>Declined</span>}
        {item.date === today && item.status === 'approved' && <span className="rounded-full bg-[#34432e] px-2.5 py-0.5 text-xs font-semibold text-white">Happening today</span>}
      </div>
      <h3 className="mt-2 break-words text-sm font-semibold">{item.title}</h3>
      <p className="mt-1 text-xs text-[#6c7662]">{when}</p>
      {item.notes && <p className={`mt-2 break-words text-sm text-[#4f574a] ${opts.clamp ? 'line-clamp-2' : ''}`}>{item.notes}</p>}
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 text-xs text-[#6c7662]">{creator && <Avatar person={creator} small />}<span className="truncate">{item.kind === 'birthday' ? 'Birthday from their profile' : `Added by ${creator?.name ?? 'a member'}`}</span></p>
        {canRemove && ev && <button type="button" disabled={reviewing === ev.id} onClick={() => removeEvent(ev)} className="min-h-9 shrink-0 rounded-lg px-2 text-xs font-semibold text-[#9a3b28] hover:bg-[#f7dfd8] disabled:opacity-50">{ev.status === 'pending' ? 'Cancel request' : ev.status === 'rejected' ? 'Dismiss' : 'Remove'}</button>}
      </div>
    </li>
  }
  function CalendarSide() {
    const dayItems = itemsOn(selectedDay)
    return <aside className="min-w-0 space-y-6">
      {isAdmin && <section id="pending-approvals" aria-labelledby="pending-title" className={`scroll-mt-6 rounded-2xl border p-5 ${pendingQueue.length ? 'border-[#ecd2a3] bg-[#fdf6e7]' : 'border-[#e1e6d9] bg-white'}`}>
        <h2 id="pending-title" className="flex items-center gap-2 font-heading text-base font-bold">Pending approvals{pendingQueue.length > 0 && <span className="rounded-full bg-[#d9715c] px-2 py-0.5 text-xs text-white">{pendingQueue.length}</span>}</h2>
        {pendingQueue.length ? <>
          <p className="mb-4 mt-1 text-xs text-[#7a6a48]">Approve to put an event on everyone’s calendar, or decline it.</p>
          <ul className="space-y-3">{pendingQueue.map(ev => <li key={ev.id} className="rounded-xl border border-[#ecd2a3] bg-white p-4">
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${CATEGORY_CHIP[ev.category] ?? CATEGORY_CHIP.Other}`}>{ev.category}</span>
            <h3 className="mt-2 break-words text-sm font-semibold">{ev.title}</h3>
            <p className="mt-1 text-xs text-[#6c7662]">{fmtDay(ev.date, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' })} · {ev.time ? fmtTime(ev.time) : 'All day'}</p>
            {ev.notes && <p className="mt-2 break-words text-sm text-[#4f574a]">{ev.notes}</p>}
            <p className="mt-2 flex items-center gap-2 text-xs text-[#6c7662]"><Avatar person={ev.author} small /><span className="truncate">Proposed by {ev.author?.name ?? 'a member'}</span></p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={reviewing === ev.id} onClick={() => reviewEvent(ev, 'approve')} className={`${button} min-h-10 px-4 disabled:opacity-60`}>Approve</button>
              <button type="button" disabled={reviewing === ev.id} onClick={() => reviewEvent(ev, 'reject')} className="inline-flex min-h-10 items-center justify-center rounded-xl border border-[#d9ddd0] bg-white px-4 text-sm font-semibold text-[#6b3a2e] hover:bg-[#f7dfd8] disabled:opacity-60">Decline</button>
            </div>
          </li>)}</ul>
        </> : <p className="mt-2 text-sm text-[#6c7662]">All caught up. No events are waiting for approval.</p>}
      </section>}
      <section aria-labelledby="day-title" className="rounded-2xl border border-[#e1e6d9] bg-white p-5">
        <h2 id="day-title" className="mb-4 font-heading text-base font-bold">{fmtDay(selectedDay, { weekday: 'long', month: 'long', day: 'numeric' })}{selectedDay === today && <span className="ml-2 text-sm font-medium text-[#a54432]">Today</span>}</h2>
        {dayItems.length ? <ul className="space-y-3">{dayItems.map(it => renderEventCard(it))}</ul> : <div className="rounded-xl bg-[#f5f7f0] p-4 text-center"><p className="text-sm text-[#5f6a55]">Nothing planned for this day yet.</p></div>}
        <button type="button" onClick={() => openEventModal(selectedDay)} className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#e4e7de] text-sm font-semibold text-[#a54432] hover:bg-[#f9e6df]"><Icon name="plus" className="h-4 w-4" />{isAdmin ? 'Add an event on this day' : 'Propose an event on this day'}</button>
      </section>
      <section aria-labelledby="upcoming-title" className="rounded-2xl border border-[#e1e6d9] bg-white p-5">
        <h2 id="upcoming-title" className="mb-4 font-heading text-base font-bold">Upcoming &amp; happening</h2>
        {upcomingItems.length ? <ul className="space-y-3">{upcomingItems.slice(0, 8).map(it => renderEventCard(it, { showDate: true, clamp: true }))}</ul> : <p className="rounded-xl bg-[#f5f7f0] p-4 text-sm text-[#5f6a55]">Nothing coming up in the next 3 months. Propose something fun!</p>}
      </section>
      {mySubmissions.length > 0 && <section aria-labelledby="mine-title" className="rounded-2xl border border-[#e1e6d9] bg-white p-5">
        <h2 id="mine-title" className="mb-1 font-heading text-base font-bold">Your submissions</h2>
        <p className="mb-4 text-xs text-[#6c7662]">Events you proposed that aren’t on the shared calendar yet.</p>
        <ul className="space-y-3">{mySubmissions.map(ev => renderEventCard({ key: `mine-${ev.id}`, kind: 'event', date: ev.date, time: ev.time, title: ev.title, category: ev.category, notes: ev.notes, author: ev.author, event: ev, status: ev.status }, { showDate: true, clamp: true }))}</ul>
      </section>}
    </aside>
  }
  function Grid(list: Memory[], source: 'feed' | 'album', inAlbum?: Album) {
    return <div className={GRID[size]}>{list.map(memory => renderMemory(memory, source, inAlbum))}</div>
  }
  /** The selection bar, shown under the tab bar while selecting. */
  function Controls() {
    return selecting ? <SelectionBar count={selectedItems.length} loaded={gridFeed.items.length} hasMore={gridFeed.hasMore} ownedCount={selectedItems.filter(ownsMemory).length} busy={bulkBusy}
      onSelectAll={() => setSelected(new Set(gridFeed.items.map(m => String(m.id))))} onClear={() => setSelected(new Set())} onDownload={downloadSelected} onDelete={deleteSelected} onExit={exitSelecting} /> : null
  }
  /**
   * Right side of the tab bar. "+ New album" exists only on the Albums tab's album list; wherever a memory grid is showing
   * (All, Photos, Videos, one album, one uploader) it holds Sort by, the view toggle and Select instead.
   */
  function tabActions() {
    if (view === 'Memories' && tab === 'Albums' && !openAlbumId) return <NewAlbumButton onClick={openCreateAlbum} />
    const gridShown = showAlbums ? !!openAlbumId && albumFeed.items.length > 0 : showUploaders ? !!openUploaderId && feed.items.length > 0 : memories.length > 0
    return gridShown ? <GalleryToolbar size={size} onSize={setSize} sort={sort} onSort={setSort} selecting={selecting} onToggleSelect={() => (selecting ? exitSelecting() : setSelecting(true))} /> : null
  }
  /** "By Uploader": one card per member who has shared something; opening one lists just their memories (filtered and paged by the server). */
  function Uploaders() {
    const person = openUploaderId ? data.members.find(m => String(m.id) === openUploaderId) : undefined
    if (openUploaderId) {
      const count = uploaderCounts?.[openUploaderId] ?? feed.total
      return <div>
        <button type="button" onClick={() => setOpenUploaderId(null)} className="mb-4 flex min-h-11 items-center gap-2 text-sm font-medium text-[#65715c]"><Icon name="arrow" className="h-4 w-4 rotate-180" />All uploaders</button>
        <div className="mb-5 flex items-center gap-3"><Avatar person={person} /><div className="min-w-0"><h2 className="truncate font-heading text-2xl font-bold tracking-tight">{person?.name || 'Member'}</h2>{count !== null && count !== undefined && <p className="mt-0.5 text-xs text-[#727b69]">{count} {count === 1 ? 'memory' : 'memories'} shared</p>}</div></div>
        {feed.items.length ? <>{Controls()}{Grid(feed.items, 'feed')}<LoadMore feed={feed} /></> : !feed.loaded ? <p role="status" className="rounded-xl bg-[#f5f7f0] p-4 text-sm text-[#68775b]">Loading memories…</p> : <p className="rounded-xl border border-dashed border-[#ccd4c1] bg-white px-5 py-10 text-center text-sm text-[#6b7463]">{person?.name || 'This member'} hasn’t shared anything yet.</p>}
      </div>
    }
    if (!uploaderCounts) return <p role="status" className="rounded-xl bg-[#f5f7f0] p-4 text-sm text-[#68775b]">Loading uploaders…</p>
    const q = query.trim().toLowerCase()
    const list = data.members.filter(m => (uploaderCounts[String(m.id)] ?? 0) > 0 && (!q || m.name.toLowerCase().includes(q)))
      .sort((a, b) => (uploaderCounts[String(b.id)] ?? 0) - (uploaderCounts[String(a.id)] ?? 0) || a.name.localeCompare(b.name))
    if (!list.length) return <div className="rounded-2xl border border-dashed border-[#ccd4c1] bg-white px-5 py-12 text-center"><Icon name="users" className="mx-auto mb-3 h-8 w-8 text-[#788b67]" /><h3 className="font-heading text-lg font-bold">{q ? 'No matching members' : 'Nobody has shared yet.'}</h3><p className="mb-5 mt-2 text-sm text-[#6b7463]">{q ? 'Try a different name.' : 'Memories will be grouped by who shared them.'}</p>{!q && <button type="button" className={button} onClick={() => setModal('upload')}>Share a memory</button>}</div>
    return <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.map(m => {
      const n = uploaderCounts[String(m.id)] ?? 0
      return <li key={String(m.id)}><button type="button" onClick={() => setOpenUploaderId(String(m.id))} className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-[#e4e7dd] bg-white p-3 text-left transition hover:shadow-md">
        <Avatar person={m} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{m.name}</span><span className="block text-xs text-[#727b69]">{n} {n === 1 ? 'memory' : 'memories'}</span></span><Icon name="chevron" className="h-4 w-4 shrink-0 text-[#70776a]" />
      </button></li>
    })}</ul>
  }
  function renderMemory(memory: Memory, source: 'feed' | 'album', inAlbum?: Album) {
    const id = String(memory.id), on = selected.has(id), video = !!memory.file?.mimeType?.startsWith('video'), label = memory.description || 'memory'
    const when = new Date(memory.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
    const open = (e: ReactMouseEvent) => { if (selecting) pickMemory(id, e.shiftKey); else setLightbox({ source, id }) }
    const check = <button type="button" aria-pressed={on} aria-label={`${on ? 'Deselect' : 'Select'} ${label}`} onClick={e => { e.stopPropagation(); pickMemory(id, e.shiftKey) }} className={`absolute left-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full border-2 transition focus-visible:opacity-100 ${on ? 'border-[#d9715c] bg-[#d9715c] text-white' : 'border-white bg-black/30 text-white'} ${selecting || on ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}><Icon name="check" className={`h-4 w-4 ${on ? '' : 'opacity-0'}`} /></button>
    const media = (cls: string, sizes: string) => video ? <div className={`flex items-center justify-center bg-[#e9ede3] text-sm ${cls}`}>{size === 'large' ? 'Play video →' : <Icon name="play" className="h-6 w-6 text-[#5d6b52]" />}</div> : <Photo media={memory.file} sizes={sizes} className={cls} />
    const ring = on ? 'ring-4 ring-inset ring-[#d9715c]' : ''
    if (size === 'small') {
      return <div key={id} className="group relative aspect-square overflow-hidden rounded-lg bg-[#eee8df]"><button type="button" title={`${memory.author?.name || 'Circle'} · ${when}`} aria-label={`${selecting ? (on ? 'Deselect' : 'Select') : 'Open'} ${label}`} className={`absolute inset-0 block h-full w-full ${selecting ? 'cursor-pointer' : 'cursor-zoom-in'}`} onClick={open}>{media('h-full w-full', '(max-width: 640px) 25vw, 15vw')}</button>{on && <span aria-hidden="true" className={`pointer-events-none absolute inset-0 ${ring}`} />}{check}</div>
    }
    const actions = <>
      <button aria-label="Love this memory" className="flex min-h-11 items-center gap-2 text-sm text-[#a85540]" onClick={async () => { if (await action('react', { memory: id })) await (source === 'album' ? albumFeed : feed).refreshOne(id) }}><Icon name="heart" className={size === 'medium' ? 'h-4 w-4' : ''} />{memory.reactions || (size === 'medium' ? '' : 'Be the first')}</button>
      {memory.file?.url && <a href={`${memory.file.url}?download=1`} download className="flex h-11 w-11 items-center justify-center" aria-label="Download memory"><Icon name="download" className={size === 'medium' ? 'h-4 w-4' : ''} /></a>}
      {inAlbum && canManage(inAlbum) && <button aria-label="Remove from album" title="Remove from album" className="flex h-11 w-11 items-center justify-center text-[#8a5a4c]" onClick={() => removeFromAlbum(inAlbum.id, id)}><Icon name="trash" className="h-4 w-4" /></button>}
    </>
    const imageButton = <div className="group relative"><button aria-label={`${selecting ? (on ? 'Deselect' : 'Select') : 'Open'} ${label}${selecting ? '' : ' full screen'}`} className={`block w-full ${selecting ? 'cursor-pointer' : 'cursor-zoom-in'}`} onClick={open}>{media(size === 'medium' ? 'aspect-[4/3] w-full' : 'h-56 w-full', size === 'medium' ? '(max-width: 640px) 50vw, 25vw' : '(max-width: 800px) 90vw, 40vw')}</button>{check}</div>
    if (size === 'medium') {
      return <article key={id} className={`overflow-hidden rounded-xl border bg-white ${on ? 'border-[#d9715c] ring-2 ring-[#d9715c]' : 'border-[#e4e7dd]'}`}>{imageButton}<div className="flex items-center gap-1.5 px-3 pb-0.5 pt-2"><Avatar person={memory.author} tiny /><p className="min-w-0 flex-1 truncate text-xs font-semibold">{memory.author?.name || 'Circle'}</p><span className="shrink-0 text-xs text-[#71796a]">{when}</span></div><div className="flex items-center justify-between px-3">{actions}</div></article>
    }
    return <article key={id} className={`overflow-hidden rounded-2xl border bg-white ${on ? 'border-[#d9715c] ring-2 ring-[#d9715c]' : 'border-[#e4e7dd]'}`}>{imageButton}<div className="p-4"><div className="flex items-center gap-2"><Avatar person={memory.author} small /><p className="text-sm font-semibold">{memory.author?.name || 'Circle'}</p><span className="ml-auto text-xs text-[#71796a]">{when}</span></div>{memory.description ? <p className="my-3 text-sm">{memory.description}</p> : <div className="h-3" />}<div className="flex items-center justify-between border-t border-[#edf0e7] pt-2">{actions}</div></div></article>
  }

  function renderPicker(items: Memory[], list: MemoryFeed) {
    if (!list.loaded) return <p role="status" className="rounded-xl bg-[#f5f7f0] p-4 text-sm text-[#68775b]">Loading memories…</p>
    if (!items.length && !list.hasMore) return <p className="rounded-xl bg-[#f5f7f0] p-4 text-sm text-[#68775b]">{list.total ? 'Every memory is already in this album.' : 'Share a memory first, then you can group memories into albums.'}</p>
    return <div className="max-h-[40vh] overflow-y-auto"><div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{items.map(m => {
      const id = String(m.id), on = picked.includes(id), video = m.file?.mimeType?.startsWith('video')
      return <button key={id} type="button" aria-pressed={on} aria-label={`${on ? 'Deselect' : 'Select'} ${m.description || 'memory'}`} onClick={() => setPicked(old => on ? old.filter(x => x !== id) : [...old, id])} className={`relative overflow-hidden rounded-xl border-2 ${on ? 'border-[#d9715c]' : 'border-transparent'}`}>
        {video ? <div className="flex h-20 items-center justify-center bg-[#e9ede3] text-xs sm:h-24">Video</div> : <Photo media={m.file} className="h-20 w-full sm:h-24" />}
        {on && <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[#d9715c] text-xs text-white">✓</span>}
      </button>
    })}</div><LoadMore feed={list} /></div>
  }

  function Albums() {
    const album = data.albums.find(a => a.id === openAlbumId)
    if (album) {
      const items = albumFeed.items
      return <div>
        <button type="button" onClick={() => setOpenAlbumId(null)} className="mb-4 flex min-h-11 items-center gap-2 text-sm font-medium text-[#65715c]"><Icon name="arrow" className="h-4 w-4 rotate-180" />All albums</button>
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h2 className="font-heading text-2xl font-bold tracking-tight">{album.title}</h2>{album.description && <p className="mt-1 text-sm text-[#6f7768]">{album.description}</p>}<p className="mt-2 text-xs text-[#727b69]">{album.memoryCount} {album.memoryCount === 1 ? 'memory' : 'memories'}{album.author ? ` · by ${album.author.name}` : ''}</p></div>
          <div className="flex flex-wrap gap-2"><button type="button" className={button} onClick={() => { setPicked([]); setModal('album-add') }}><Icon name="plus" className="h-4 w-4" />Add memories</button>{isAlbumCreator(album) && <button type="button" aria-label="Edit album name and description" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#e4e7de] bg-white px-4 text-sm font-semibold text-[#465c36]" onClick={() => openEditAlbum(album)}><Icon name="edit" className="h-4 w-4" />Edit</button>}{canManage(album) && <button type="button" aria-label="Delete album" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#e4e7de] bg-white px-4 text-sm font-semibold text-[#a34230]" onClick={() => deleteAlbum(album)}><Icon name="trash" className="h-4 w-4" />Delete</button>}</div></div>
        {items.length ? <>{Controls()}{Grid(items, 'album', album)}<LoadMore feed={albumFeed} /></> : !albumFeed.loaded && album.memoryCount > 0 ? <p role="status" className="rounded-xl bg-[#f5f7f0] p-4 text-sm text-[#68775b]">Loading this album…</p> : <div className="rounded-2xl border border-dashed border-[#ccd4c1] bg-white px-5 py-12 text-center"><Icon name="album" className="mx-auto mb-3 h-8 w-8 text-[#788b67]" /><h3 className="font-heading text-lg font-bold">This album is empty.</h3><p className="mb-5 mt-2 text-sm text-[#6b7463]">Add a few memories to fill it up.</p><button type="button" className={button} onClick={() => { setPicked([]); setModal('album-add') }}>Add memories</button></div>}
      </div>
    }
    const list = data.albums.filter(a => a.title.toLowerCase().includes(query.toLowerCase()))
    if (!list.length) return <div className="rounded-2xl border border-dashed border-[#ccd4c1] bg-white px-5 py-12 text-center"><Icon name="album" className="mx-auto mb-3 h-8 w-8 text-[#788b67]" /><h3 className="font-heading text-lg font-bold">{query ? 'No matching albums' : 'No albums yet.'}</h3><p className="mb-5 mt-2 text-sm text-[#6b7463]">{data.albumsReady === false ? 'Albums need a one-time database update (apply supabase/migrations/20260102000000_albums.sql).' : 'Group your favourite moments into an album, like “Beach weekend”.'}</p><button type="button" className={button} onClick={openCreateAlbum}>Create your first album</button></div>
    return <div className="grid gap-5 sm:grid-cols-2">{list.map(a => {
      const cover = a.cover
      return <button key={a.id} type="button" onClick={() => setOpenAlbumId(a.id)} className="overflow-hidden rounded-2xl border border-[#e4e7dd] bg-white text-left transition hover:shadow-md">
        {cover?.mimeType?.startsWith('video') ? <div className="relative h-44 w-full overflow-hidden bg-[#e9ede3]"><video src={`${cover.url}#t=0.1`} preload="metadata" muted playsInline aria-hidden="true" tabIndex={-1} className="h-full w-full object-cover" /><span aria-hidden="true" className="absolute bottom-3 right-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white"><Icon name="play" className="h-4 w-4" /></span></div> : cover ? <Photo media={cover} className="h-44 w-full" /> : <div className="flex h-44 items-center justify-center bg-[#eee8df] text-[#846c5c]"><Icon name="album" className="h-9 w-9" /></div>}
        <div className="p-4"><p className="truncate font-heading text-base font-bold">{a.title}</p><p className="mt-1 text-xs text-[#727b69]">{a.memoryCount} {a.memoryCount === 1 ? 'memory' : 'memories'}{a.author ? ` · ${a.author.name}` : ''}</p></div>
      </button>
    })}</div>
  }

}
