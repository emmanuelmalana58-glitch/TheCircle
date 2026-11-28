'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MORE_EMOJIS, QUICK_EMOJIS, messageSnippet, type ChatMessage } from '@/lib/chat-shared'
import { Avatar, Icon, Lightbox, type IconName } from '../ui'
import type { Memory, Person } from '../circle-types'
import { Composer, type ComposerHandle } from './composer'
import { MessageRow, nameOf } from './message-row'
import { Popover } from './popover'
import type { ChatApi } from './use-chat'

const GROUP_GAP_MS = 5 * 60 * 1000
const dayKey = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` }
function dayLabel(iso: string) {
  const d = new Date(iso), now = new Date(), yesterday = new Date(now.getTime() - 86400000)
  if (dayKey(iso) === dayKey(now.toISOString())) return 'Today'
  if (dayKey(iso) === dayKey(yesterday.toISOString())) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}
function seenAgo(iso?: string) {
  if (!iso) return 'Not seen yet'
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000)
  if (mins < 2) return 'Active now'
  if (mins < 60) return `Active ${mins}m ago`
  if (mins < 60 * 24) return `Active ${Math.round(mins / 60)}h ago`
  return `Seen ${new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
}

const NAV_PILLS: { name: string; icon: IconName }[] = [{ name: 'Home', icon: 'home' }, { name: 'Memories', icon: 'photo' }, { name: 'Calendar', icon: 'calendar' }, { name: 'Members', icon: 'users' }]

// ------------------------------------------------------------- side panels
/** Who is around right now, and a one-tap way to @mention them. */
function PeoplePanel({ chat, members, onMention, goTo }: { chat: ChatApi; members: Person[]; onMention: (username: string) => void; goTo: (view: string) => void }) {
  const active = new Set(chat.activeIds)
  const seen = new Map(chat.presence.map(p => [p.id, p.lastSeenAt]))
  const others = members.filter(p => String(p.id) !== chat.meId)
  const online = others.filter(p => active.has(String(p.id)))
  const away = others.filter(p => !active.has(String(p.id))).sort((a, b) => (seen.get(String(b.id)) ?? '').localeCompare(seen.get(String(a.id)) ?? ''))
  const row = (p: Person, isActive: boolean) => <li key={p.id} className="flex items-center gap-3 rounded-xl px-2 py-1.5">
    <span className="relative"><Avatar person={p} small />{isActive && <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-[#6c8656]" />}</span>
    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{p.name}</span><span className="block truncate text-xs text-[#6c7562]">{isActive ? 'Active now' : seenAgo(seen.get(String(p.id)))}</span></span>
    <button type="button" aria-label={`Mention ${p.name}`} title={`Mention @${p.username}`} onClick={() => onMention(p.username)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#8a5a4c] hover:bg-[#f9e6df]"><Icon name="at" className="h-4 w-4" /></button>
  </li>
  return <div>
    <h3 className="px-2 pb-1 pt-1 text-xs font-semibold uppercase tracking-[1.4px] text-[#73776d]">Active now · {online.length}</h3>
    {online.length ? <ul>{online.map(p => row(p, true))}</ul> : <p className="px-2 pb-2 text-sm text-[#6c7562]">No one else is here right now.</p>}
    {away.length > 0 && <><h3 className="px-2 pb-1 pt-3 text-xs font-semibold uppercase tracking-[1.4px] text-[#73776d]">Everyone else</h3><ul>{away.map(p => row(p, false))}</ul></>}
    <button type="button" onClick={() => goTo('Members')} className="mt-2 flex min-h-11 w-full items-center justify-between rounded-xl px-2 text-sm font-medium text-[#667957] hover:bg-[#f5f7f0]">All members<Icon name="arrow" className="h-4 w-4" /></button>
  </div>
}

/** Pinned messages and the polls in the conversation, each one tap away from the message itself. */
function PinsPanel({ chat, people, onJump, onUnpin }: { chat: ChatApi; people: Map<string, Person>; onJump: (id: string) => void; onUnpin: (m: ChatMessage) => void }) {
  const polls = chat.messages.filter(m => m.kind === 'poll' && !m.unsent && m.poll).sort((a, b) => Number(a.poll!.closed) - Number(b.poll!.closed) || b.createdAt.localeCompare(a.createdAt))
  return <div>
    <h3 className="flex items-center gap-1.5 px-2 pb-1 pt-1 text-xs font-semibold uppercase tracking-[1.4px] text-[#73776d]"><Icon name="pin" className="h-3.5 w-3.5" />Pinned · {chat.pinned.length}</h3>
    {chat.pinned.length ? <ul>{chat.pinned.map(m => <li key={m.id} className="flex items-center gap-1 rounded-xl hover:bg-[#f5f7f0]">
      <button type="button" onClick={() => onJump(m.id)} className="min-w-0 flex-1 px-2 py-2 text-left"><span className="block text-xs font-semibold text-[#5c6654]">{m.authorId === chat.meId ? 'You' : nameOf(people, m.authorId)} · {new Date(m.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span><span className="line-clamp-2 break-words text-sm">{messageSnippet(m)}</span></button>
      <button type="button" aria-label="Unpin" title="Unpin" onClick={() => onUnpin(m)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#6c7562] hover:bg-stone-200/60"><Icon name="close" className="h-4 w-4" /></button>
    </li>)}</ul> : <p className="px-2 pb-2 text-sm text-[#6c7562]">Pin a message from its ⋯ menu to keep it handy.</p>}
    <h3 className="flex items-center gap-1.5 px-2 pb-1 pt-3 text-xs font-semibold uppercase tracking-[1.4px] text-[#73776d]"><Icon name="poll" className="h-3.5 w-3.5" />Polls · {polls.length}</h3>
    {polls.length ? <ul>{polls.map(m => {
      const votes = m.poll!.options.reduce((n, o) => n + o.voterIds.length, 0)
      const voted = m.poll!.options.some(o => o.voterIds.includes(chat.meId))
      return <li key={m.id}><button type="button" onClick={() => onJump(m.id)} className="w-full rounded-xl px-2 py-2 text-left hover:bg-[#f5f7f0]"><span className="line-clamp-2 break-words text-sm font-semibold">{m.poll!.question}</span><span className="text-xs text-[#6c7562]">{m.poll!.closed ? 'Ended' : voted ? 'You voted' : 'Open · tap to vote'} · {votes} {votes === 1 ? 'vote' : 'votes'}</span></button></li>
    })}</ul> : <p className="px-2 pb-1 text-sm text-[#6c7562]">No polls yet. Use + in the message box to start one.</p>}
  </div>
}

// ------------------------------------------------------------------ chat
export function GroupChat({ chat, user, members, goTo, notify, jumpToId, onJumpHandled, heightClass }: {
  chat: ChatApi
  user: Person
  members: Person[]
  goTo: (view: string) => void
  notify: (message: string) => void
  /** Open the chat scrolled to this message (from the home preview or a mention). */
  jumpToId?: string | null
  onJumpHandled?: () => void
  heightClass: string
}) {
  const meId = chat.meId
  const people = useMemo(() => new Map<string, Person>([...members, user].map(p => [String(p.id), p])), [members, user])
  const others = useMemo(() => members.filter(p => String(p.id) !== meId), [members, meId])
  const scroller = useRef<HTMLDivElement>(null)
  const composer = useRef<ComposerHandle>(null)
  const didInit = useRef(false)
  const wasNearBottom = useRef(true)
  const restore = useRef<{ height: number; top: number } | null>(null)
  const lastSeenId = useRef<string | undefined>(undefined)

  const [anchor, setAnchor] = useState<string | null>(null) // read marker at the moment the chat was opened
  const [nearBottom, setNearBottom] = useState(true)
  const [far, setFar] = useState(false)
  const [visible, setVisible] = useState(true)
  const [replyId, setReplyId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const [pendingJump, setPendingJump] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ id: string; kind: 'react' | 'more'; rect: DOMRect } | null>(null)
  const [showMoreEmoji, setShowMoreEmoji] = useState(false)
  const [lightboxId, setLightboxId] = useState<string | null>(null)
  const [panel, setPanel] = useState<'people' | 'pins' | null>(null)
  const [pinIndex, setPinIndex] = useState(0)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [dragging, setDragging] = useState(false)

  const { messages } = chat
  const replyMsg = replyId ? messages.find(m => m.id === replyId) ?? null : null
  const lastMessage = messages[messages.length - 1]

  useEffect(() => { if (anchor === null && chat.lastRead !== null) setAnchor(chat.lastRead) }, [anchor, chat.lastRead])
  useEffect(() => {
    const onVis = () => setVisible(document.visibilityState === 'visible')
    onVis(); document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  // ---- scrolling
  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = scroller.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior })
  }, [])
  const onScroll = useCallback(() => {
    const el = scroller.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    wasNearBottom.current = distance < 120
    setNearBottom(distance < 120)
    setFar(distance > 360)
    setMenu(null)
    if (el.scrollTop < 120 && chat.hasMore && !chat.loadingOlder && !restore.current) void loadEarlier()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.hasMore, chat.loadingOlder])

  async function loadEarlier() {
    const el = scroller.current
    if (!el) return
    restore.current = { height: el.scrollHeight, top: el.scrollTop }
    const loaded = await chat.loadOlder()
    if (!loaded) restore.current = null
  }
  const firstId = messages[0]?.id
  useLayoutEffect(() => {
    const el = scroller.current, r = restore.current
    if (!el || !r) return
    el.scrollTop = r.top + (el.scrollHeight - r.height)
    restore.current = null
  }, [firstId])

  // The first unread message (relative to when the chat was opened).
  const firstUnreadId = useMemo(() => (anchor === null ? undefined : messages.find(m => !m.pending && !m.unsent && m.authorId !== meId && m.createdAt > anchor)?.id), [messages, anchor, meId])

  const find = useCallback((id: string) => scroller.current?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`) ?? null, [])

  // Opening the chat: land on the first unread message (with a little context above it) or on the newest one.
  useEffect(() => {
    if (didInit.current || chat.status !== 'ready' || anchor === null) return
    didInit.current = true
    const el = scroller.current
    if (!el) return
    const divider = el.querySelector<HTMLElement>('[data-unread-divider]')
    if (divider && !jumpToId) el.scrollTop = Math.max(0, divider.offsetTop - 56)
    else el.scrollTop = el.scrollHeight
    onScroll()
  }, [chat.status, anchor, jumpToId, onScroll])

  // New messages: follow them if you were at the bottom (or you sent them); otherwise leave the scroll alone and show the pill.
  useEffect(() => {
    if (!didInit.current || !lastMessage || lastSeenId.current === lastMessage.id) { lastSeenId.current = lastMessage?.id; return }
    const first = lastSeenId.current === undefined
    lastSeenId.current = lastMessage.id
    if (first) return
    if (lastMessage.authorId === meId || wasNearBottom.current) requestAnimationFrame(() => scrollToBottom('smooth'))
  }, [lastMessage, meId, scrollToBottom])

  // Mark everything read once you are looking at the newest messages.
  useEffect(() => { if (didInit.current && nearBottom && visible && messages.length) chat.markRead() }, [nearBottom, visible, lastMessage?.id, messages.length, chat])

  // ---- jumping to a message (reply quotes, pins, polls, mentions, home preview)
  const jumpTo = useCallback(async (id: string) => {
    setPanel(null); setMenu(null)
    if (!(await chat.loadUntil(id))) { notify('That message is too far back to find.'); return }
    setPendingJump(id)
  }, [chat, notify])
  useEffect(() => {
    if (!pendingJump) return
    const el = find(pendingJump)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setHighlightId(pendingJump); setPendingJump(null)
    const t = setTimeout(() => setHighlightId(null), 1900)
    return () => clearTimeout(t)
  }, [pendingJump, messages, find])
  useEffect(() => {
    if (!jumpToId || chat.status !== 'ready' || !didInit.current) return
    void jumpTo(jumpToId); onJumpHandled?.()
  }, [jumpToId, chat.status, anchor, jumpTo, onJumpHandled])

  const jumpToUnread = () => {
    const divider = scroller.current?.querySelector<HTMLElement>('[data-unread-divider]')
    if (divider && divider.getBoundingClientRect().top > (scroller.current?.getBoundingClientRect().bottom ?? 0) - 40) divider.scrollIntoView({ block: 'center', behavior: 'smooth' })
    else scrollToBottom()
  }
  const jumpToMention = () => {
    const list = chat.mentionUnread
    if (!list.length) return
    void jumpTo(list[mentionIndex % list.length].id); setMentionIndex(i => i + 1)
  }
  const pinned = chat.pinned
  const cyclePin = () => {
    if (!pinned.length) return
    const target = pinned[pinIndex % pinned.length]
    void jumpTo(target.id); setPinIndex(i => (i + 1) % pinned.length)
  }

  // ---- message actions
  const guard = useCallback((promise: Promise<unknown>) => promise.catch(e => notify((e as Error).message)), [notify])
  const onReply = useCallback((m: ChatMessage) => { setReplyId(m.id); setSelectedId(null); setMenu(null); composer.current?.focus() }, [])
  const cancelReply = useCallback(() => setReplyId(null), [])
  const onReact = useCallback((id: string, emoji: string) => { setMenu(null); setShowMoreEmoji(false); void guard(chat.react(id, emoji)) }, [chat, guard])
  const onVote = useCallback((id: string, optionId: string) => void guard(chat.vote(id, optionId)), [chat, guard])
  const onToggleClosed = useCallback((m: ChatMessage) => void guard(chat.closePoll(m.id, !m.poll?.closed)), [chat, guard])
  const onMenu = useCallback((m: ChatMessage, kind: 'react' | 'more', rect: DOMRect) => { setShowMoreEmoji(false); setMenu({ id: m.id, kind, rect }) }, [])
  const closeMenu = useCallback(() => { setMenu(null); setShowMoreEmoji(false) }, [])
  const onEditSave = useCallback(async (id: string, text: string) => {
    try { await chat.edit(id, text); setEditingId(null) } catch (e) { notify((e as Error).message) }
  }, [chat, notify])
  const cancelEdit = useCallback(() => setEditingId(null), [])
  const onOpenImage = useCallback((id: string) => setLightboxId(id), [])
  const closeLightbox = useCallback(() => setLightboxId(null), [])
  async function unsend(m: ChatMessage) {
    closeMenu()
    if (!window.confirm('Unsend this message? Everyone in the circle will see “Message unsent”.')) return
    if (replyId === m.id) setReplyId(null)
    if (editingId === m.id) setEditingId(null)
    await guard(chat.unsend(m.id))
  }

  // ---- photo viewer
  const photos = messages.filter(m => m.kind === 'image' && !m.unsent && m.media)
  const photoIndex = lightboxId ? photos.findIndex(m => m.id === lightboxId) : -1
  const photo = photoIndex >= 0 ? photos[photoIndex] : undefined
  useEffect(() => { if (lightboxId && chat.status === 'ready' && !photo) setLightboxId(null) }, [lightboxId, photo, chat.status])
  const photoMemory: Memory | undefined = photo && { id: photo.id, description: photo.text, date: photo.createdAt.slice(0, 10), author: people.get(photo.authorId), file: { id: photo.id, url: photo.media!.url, alt: photo.text || 'A photo from the group chat', mimeType: photo.media!.mimeType } }
  const goPhoto = (delta: number) => { const next = photos[photoIndex + delta]; return next ? () => setLightboxId(next.id) : undefined }

  // ---- header content
  const typingNames = chat.typingIds.map(id => people.get(id)?.name.split(' ')[0] ?? 'Someone')
  const activeMembers = chat.activeIds.map(id => people.get(id)).filter((p): p is Person => !!p)
  const menuMessage = menu ? messages.find(m => m.id === menu.id) : undefined
  const mention = (username: string) => { setPanel(null); composer.current?.insertMention(username) }

  // ---- list with day separators, unread divider and bubble grouping
  const rows = messages.map((m, i) => {
    const prev = messages[i - 1], next = messages[i + 1]
    const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt)
    const divider = m.id === firstUnreadId
    const joinsPrev = !!prev && !newDay && !divider && prev.authorId === m.authorId && Math.abs(Date.parse(m.createdAt) - Date.parse(prev.createdAt)) < GROUP_GAP_MS
    const joinsNext = !!next && dayKey(next.createdAt) === dayKey(m.createdAt) && next.id !== firstUnreadId && next.authorId === m.authorId && Math.abs(Date.parse(next.createdAt) - Date.parse(m.createdAt)) < GROUP_GAP_MS
    return { m, newDay, divider, groupedTop: joinsPrev, lastInGroup: !joinsNext }
  })

  const headerBtn = 'relative flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-[#e4e7de] bg-white px-3 text-sm font-medium text-[#5c6654] hover:bg-[#f5f7f0] xl:hidden'
  return <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
    <section
      aria-label="The group chat"
      className={`relative flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[#dfe5d5] bg-white ${heightClass}`}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
      onDragLeave={e => { if (e.currentTarget === e.target) setDragging(false) }}
      onDrop={e => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (f) composer.current?.attach(f) }}
    >
      {/* header */}
      <header className="relative z-20 border-b border-[#e8ecdf] bg-[#fcfcf9]">
        <div className="flex items-center gap-2 px-3 py-2.5 sm:px-4">
          <button type="button" aria-label="Back to Home" onClick={() => goTo('Home')} className="-ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#5c6654] hover:bg-[#eef0e9] lg:hidden"><Icon name="back" className="h-6 w-6" /></button>
          <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#edf1e6] text-[#687c54] sm:flex"><Icon name="chat" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-heading text-base font-bold">The group chat</h2>
            <p className="flex items-center gap-1.5 truncate text-xs text-[#6c7562]" aria-live="polite">
              {typingNames.length ? <span className="text-[#567047]">{typingNames.length === 1 ? `${typingNames[0]} is typing…` : 'Several friends are typing…'}</span>
                : activeMembers.length ? <><span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[#6c8656]" />{activeMembers.length} active now<span className="hidden sm:inline"> · {members.length} in the circle</span></>
                : `${members.length} ${members.length === 1 ? 'person' : 'people'} in the circle`}
            </p>
          </div>
          <button type="button" aria-haspopup="true" aria-expanded={panel === 'people'} aria-label={`Active members: ${activeMembers.length} online`} onClick={() => setPanel(p => (p === 'people' ? null : 'people'))} className={`${headerBtn} ${panel === 'people' ? '!bg-[#f9e6df]' : ''}`}>
            {activeMembers.length ? <span className="flex -space-x-2">{activeMembers.slice(0, 3).map(p => <span key={p.id} className="rounded-full ring-2 ring-white"><Avatar person={p} tiny /></span>)}</span> : <Icon name="users" className="h-4 w-4" />}
            <span className="hidden sm:inline">{activeMembers.length ? `${activeMembers.length} active` : 'Members'}</span>
          </button>
          <button type="button" aria-haspopup="true" aria-expanded={panel === 'pins'} aria-label="Pinned messages and polls" onClick={() => setPanel(p => (p === 'pins' ? null : 'pins'))} className={`${headerBtn} ${panel === 'pins' ? '!bg-[#f9e6df]' : ''}`}>
            <Icon name="pin" className="h-4 w-4" /><span className="hidden sm:inline">Pins &amp; polls</span>
            {pinned.length > 0 && <span className="rounded-full bg-[#d9715c] px-1.5 text-xs text-white">{pinned.length}</span>}
          </button>
        </div>
        {/* switch to the other parts of Circle without opening the menu */}
        <nav aria-label="Go to another part of Circle" className="flex gap-1.5 overflow-x-auto px-3 pb-2.5 sm:px-4 lg:hidden [scrollbar-width:none]">
          {NAV_PILLS.map(item => <button key={item.name} type="button" onClick={() => goTo(item.name)} className="flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-[#e4e7de] bg-white px-3 text-xs font-semibold text-[#5c6654] hover:bg-[#f5f7f0]"><Icon name={item.icon} className="h-3.5 w-3.5" />{item.name}</button>)}
        </nav>
        {pinned.length > 0 && <button type="button" onClick={cyclePin} aria-label={`Pinned message ${(pinIndex % pinned.length) + 1} of ${pinned.length}. Jump to it`} className="flex min-h-11 w-full items-center gap-2.5 border-t border-[#f0e6c8] bg-[#fffaf0] px-4 text-left">
          <Icon name="pin" className="h-4 w-4 shrink-0 text-[#b9873a]" />
          <span className="min-w-0 flex-1"><span className="block text-[11px] font-semibold uppercase tracking-wide text-[#8a5a14]">Pinned{pinned.length > 1 ? ` · ${(pinIndex % pinned.length) + 1} of ${pinned.length}` : ''}</span><span className="block truncate text-sm text-[#4f574a]">{messageSnippet(pinned[pinIndex % pinned.length])}</span></span>
          <Icon name="down" className="h-4 w-4 shrink-0 text-[#b9873a]" />
        </button>}
        {panel && <>
          <button type="button" tabIndex={-1} aria-label="Close panel" className="fixed inset-0 z-10 cursor-default" onClick={() => setPanel(null)} />
          <div role="dialog" aria-label={panel === 'people' ? 'Active members' : 'Pinned messages and polls'} onKeyDown={e => { if (e.key === 'Escape') setPanel(null) }} className="absolute right-3 top-[calc(100%+6px)] z-20 max-h-[min(26rem,60vh)] w-[min(22rem,calc(100%-1.5rem))] overflow-y-auto rounded-2xl border border-[#e5e3de] bg-white p-2 shadow-xl">
            {panel === 'people' ? <PeoplePanel chat={chat} members={members} onMention={mention} goTo={goTo} /> : <PinsPanel chat={chat} people={people} onJump={id => void jumpTo(id)} onUnpin={m => void guard(chat.pin(m.id, false))} />}
          </div>
        </>}
      </header>

      {/* messages */}
      <div className="relative min-h-0 flex-1">
        <div ref={scroller} onScroll={onScroll} role="log" aria-live="polite" aria-relevant="additions" aria-label="Group chat messages" tabIndex={0} className="h-full overflow-y-auto overscroll-contain px-3 pb-4 pt-3 sm:px-5" onClick={e => { if (e.target === e.currentTarget) setSelectedId(null) }}>
          {chat.hasMore && <div className="flex justify-center py-2"><button type="button" onClick={() => void loadEarlier()} disabled={chat.loadingOlder} className="min-h-9 rounded-full border border-[#e4e7de] bg-white px-4 text-xs font-semibold text-[#5c6654] hover:bg-[#f5f7f0] disabled:opacity-60">{chat.loadingOlder ? 'Loading…' : 'Load earlier messages'}</button></div>}
          {chat.status === 'loading' && !messages.length && <div role="status" className="flex h-full items-center justify-center text-sm text-[#6c7562]">Opening the conversation…</div>}
          {chat.status === 'error' && !messages.length && <div role="alert" className="mx-auto mt-10 max-w-sm rounded-2xl bg-[#f7dfd8] p-5 text-center text-sm text-[#7e2f20]"><p>{chat.error}</p><button type="button" onClick={() => void chat.refresh()} className="mt-3 min-h-11 rounded-xl bg-white px-4 font-semibold">Try again</button></div>}
          {chat.status === 'ready' && !messages.length && <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="relative mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-[#f2e9de]"><Icon name="chat" className="h-7 w-7 text-[#b16e51]" /><span className="absolute bottom-0 right-0 h-4 w-4 rounded-full border-[3px] border-white bg-[#9eb186]" /></div>
            <h3 className="text-sm font-semibold">The best kind of group chat.</h3>
            <p className="mt-2 max-w-[240px] text-sm leading-relaxed text-[#727b68]">Inside jokes, weekend plans, and all the “you had to be there” moments. Say hello!</p>
          </div>}
          {rows.map(({ m, newDay, divider, groupedTop, lastInGroup }) => <div key={m.clientId ?? m.id}>
            {newDay && <div className="my-3 flex justify-center"><span className="rounded-full bg-[#f1f3eb] px-3 py-1 text-xs font-medium text-[#6c7562]">{dayLabel(m.createdAt)}</span></div>}
            {divider && <div data-unread-divider className="my-3 flex items-center gap-3 text-xs font-semibold text-[#b5503b]" role="separator" aria-label="New messages"><span className="h-px flex-1 bg-[#efc9bd]" />New messages<span className="h-px flex-1 bg-[#efc9bd]" /></div>}
            <MessageRow
              m={m} meId={meId} people={people} members={members}
              showName={!groupedTop} showAvatar={lastInGroup} groupedTop={groupedTop} lastInGroup={lastInGroup}
              selected={selectedId === m.id} highlighted={highlightId === m.id} editing={editingId === m.id}
              onSelect={setSelectedId} onReply={onReply} onJump={id => void jumpTo(id)} onMenu={onMenu} onReact={onReact}
              onOpenImage={onOpenImage} onVote={onVote} onToggleClosed={onToggleClosed}
              onEditSave={onEditSave} onEditCancel={cancelEdit} onRetry={id => void chat.retrySend(id)} onDiscard={chat.discardPending}
            />
          </div>)}
        </div>

        {/* floating jump controls */}
        {chat.mentionCount > 0 && <button type="button" onClick={jumpToMention} className="absolute right-3 top-3 z-10 flex min-h-10 items-center gap-1.5 rounded-full bg-[#f6c85f] px-3.5 text-xs font-bold text-[#5c3d00] shadow-md hover:bg-[#f0bd4a]"><Icon name="at" className="h-3.5 w-3.5" />{chat.mentionCount} {chat.mentionCount === 1 ? 'mention' : 'mentions'}</button>}
        {!nearBottom && chat.unreadCount > 0 && <button type="button" onClick={jumpToUnread} className="absolute bottom-3 left-1/2 z-10 flex min-h-10 -translate-x-1/2 items-center gap-1.5 rounded-full bg-[#df705a] px-4 text-xs font-bold text-white shadow-lg hover:bg-[#d96049]"><Icon name="down" className="h-4 w-4" />{chat.unreadCount} new {chat.unreadCount === 1 ? 'message' : 'messages'}</button>}
        {far && <button type="button" aria-label="Jump to latest message" title="Jump to latest" onClick={() => scrollToBottom()} className="absolute bottom-3 right-3 z-10 flex h-11 w-11 items-center justify-center rounded-full border border-[#e4e7de] bg-white text-[#5c6654] shadow-lg hover:bg-[#f5f7f0]"><Icon name="down" className="h-5 w-5" /></button>}
        {dragging && <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-[#d9715c] bg-[#fdf0ea]/90 text-sm font-semibold text-[#a54432]">Drop a photo to send it</div>}
      </div>

      <Composer ref={composer} chat={chat} members={others} people={people} reply={replyMsg} typingNames={typingNames} onCancelReply={cancelReply} onJump={id => void jumpTo(id)} onSent={() => requestAnimationFrame(() => scrollToBottom())} notify={notify} />

      {menu && menuMessage && !menuMessage.unsent && (menu.kind === 'react'
        ? <Popover rect={menu.rect} width={showMoreEmoji ? 292 : 280} height={showMoreEmoji ? 280 : 70} label="React to message" onClose={closeMenu}>
            {(() => {
              const mine = new Set(menuMessage.reactions.filter(r => r.userIds.includes(meId)).map(r => r.emoji))
              const btn = (emoji: string) => <button key={emoji} type="button" role="menuitem" aria-label={`React with ${emoji}`} aria-pressed={mine.has(emoji)} onClick={() => onReact(menuMessage.id, emoji)} className={`flex h-11 w-11 items-center justify-center rounded-full text-2xl transition hover:scale-110 hover:bg-[#f5f7f0] ${mine.has(emoji) ? 'bg-[#fdf0ea] ring-2 ring-[#d9715c]' : ''}`}>{emoji}</button>
              return <>
                <div className="flex items-center justify-between">{QUICK_EMOJIS.map(btn)}<button type="button" role="menuitem" aria-label="More emojis" aria-expanded={showMoreEmoji} onClick={() => setShowMoreEmoji(v => !v)} className={`flex h-11 w-11 items-center justify-center rounded-full text-[#6c7562] hover:bg-[#f5f7f0] ${showMoreEmoji ? 'bg-[#eef0e9]' : ''}`}><Icon name="plus" /></button></div>
                {showMoreEmoji && <div className="mt-1 grid grid-cols-6 gap-0.5 border-t border-[#eef0e9] pt-1.5">{MORE_EMOJIS.map(btn)}</div>}
              </>
            })()}
          </Popover>
        : <Popover rect={menu.rect} width={220} height={300} label="Message options" onClose={closeMenu}>
            {(() => {
              const mine = menuMessage.authorId === meId
              const item = 'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm hover:bg-[#f5f7f0]'
              return <>
                <button type="button" role="menuitem" className={item} onClick={() => onReply(menuMessage)}><Icon name="reply" className="h-4 w-4" />Reply</button>
                <button type="button" role="menuitem" className={item} onClick={() => { closeMenu(); void guard(chat.pin(menuMessage.id, !menuMessage.pinnedAt)) }}><Icon name="pin" className="h-4 w-4" />{menuMessage.pinnedAt ? 'Unpin' : 'Pin to top'}</button>
                {menuMessage.kind !== 'voice' && menuMessage.kind !== 'poll' && menuMessage.text && <button type="button" role="menuitem" className={item} onClick={() => { closeMenu(); navigator.clipboard?.writeText(menuMessage.text).then(() => notify('Copied to clipboard.'), () => notify('Couldn’t copy. Select the text instead.')) }}><Icon name="copy" className="h-4 w-4" />Copy text</button>}
                {mine && (menuMessage.kind === 'text' || menuMessage.kind === 'image') && <button type="button" role="menuitem" className={item} onClick={() => { closeMenu(); setSelectedId(null); setEditingId(menuMessage.id) }}><Icon name="edit" className="h-4 w-4" />{menuMessage.kind === 'image' ? 'Edit caption' : 'Edit message'}</button>}
                {mine && <button type="button" role="menuitem" className={`${item} text-[#a34230] hover:!bg-[#f7dfd8]`} onClick={() => void unsend(menuMessage)}><Icon name="trash" className="h-4 w-4" />Unsend</button>}
              </>
            })()}
          </Popover>)}
      {photoMemory && <Lightbox memory={photoMemory} close={closeLightbox} position={{ index: photoIndex, total: photos.length }} onPrev={goPhoto(-1)} onNext={goPhoto(1)} preload={[-1, 1].map(d => photos[photoIndex + d]?.media?.url).filter((u): u is string => !!u)} />}
    </section>

    {/* wide screens: people, pins and polls stay visible beside the conversation */}
    <aside aria-label="Chat details" className="hidden min-w-0 space-y-5 xl:block">
      <section className="rounded-2xl border border-[#e1e6d9] bg-white p-4"><PeoplePanel chat={chat} members={members} onMention={mention} goTo={goTo} /></section>
      <section className="rounded-2xl border border-[#e1e6d9] bg-white p-4"><PinsPanel chat={chat} people={people} onJump={id => void jumpTo(id)} onUnpin={m => void guard(chat.pin(m.id, false))} /></section>
    </aside>
  </div>
}

