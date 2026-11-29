'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ACTIVE_WINDOW_MS, TYPING_WINDOW_MS, type ChatMessage, type ChatPayload, type ChatPoll, type ChatPresence, type ChatReplyPreview } from '@/lib/chat-shared'
import { needsDirectUpload, uploadDirect } from '@/lib/upload-client'

type ChatResponse = ChatPayload & { pinned?: ChatMessage[] }
type Status = 'loading' | 'ready' | 'error'

const time = (m: ChatMessage) => Date.parse(m.createdAt) || 0
const byTime = (a: ChatMessage, b: ChatMessage) => time(a) - time(b) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
/** Delivered messages in time order, followed by the ones still being sent (in the order they were typed). */
const order = (list: ChatMessage[]) => [...list.filter(m => !m.pending).sort(byTime), ...list.filter(m => m.pending)]
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function previewOf(m: ChatMessage): ChatReplyPreview {
  return { id: m.id, kind: m.kind, text: m.unsent ? '' : m.text.slice(0, 140), authorId: m.authorId, unsent: m.unsent, imageUrl: !m.unsent && m.kind === 'image' ? m.media?.url : undefined }
}

async function request(init?: RequestInit, query = '') {
  const res = await fetch(`/chat-api${query}`, { cache: 'no-store', ...init })
  const json = await res.json().catch(() => null)
  if (res.status === 401) { window.location.replace('/login'); throw new Error('Please sign in again.') }
  if (!res.ok) throw new Error(json?.error || 'Please try again.')
  return json
}
function formOf(fields: Record<string, string | Blob | string[] | undefined>) {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue
    if (Array.isArray(value)) value.forEach(v => form.append(key, v))
    else if (value instanceof File) form.set(key, value, value.name)
    else if (value instanceof Blob) form.set(key, value, 'voice')
    else form.set(key, value)
  }
  return form
}

export type SendPhoto = { file: File; caption: string; width?: number; height?: number }
export type SendVoice = { blob: Blob; mimeType: string; fileName: string; durationMs: number; waveform: number[] }

/**
 * Client state for the group chat: loads and live-syncs messages (polling /chat-api), keeps optimistic
 * UI for sends / reactions / votes, tracks unread + mention counts and exposes every chat action.
 */
export function useChat(user: { id: string | number } | null, opts: { active: boolean; onMention?: (message: ChatMessage) => void }) {
  const meId = user ? String(user.id) : ''
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [pinned, setPinned] = useState<ChatMessage[]>([])
  const [presence, setPresence] = useState<ChatPresence[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [status, setStatus] = useState<Status>('loading')
  const [error, setError] = useState('')
  const [lastRead, setLastRead] = useState<string | null>(null)

  const store = useRef<ChatMessage[]>([])
  const inflight = useRef(false)
  const olderLoaded = useRef(false)
  const hasMoreRef = useRef(false)
  const loadingOlderRef = useRef(false)
  const seen = useRef<Set<string> | null>(null)
  const readLoaded = useRef(false)
  const activeRef = useRef(opts.active)
  const onMentionRef = useRef(opts.onMention)
  const lastTyping = useRef(0)
  const retries = useRef(new Map<string, { text: string; replyTo?: string }>())
  useEffect(() => { activeRef.current = opts.active; onMentionRef.current = opts.onMention })

  const commit = useCallback((next: ChatMessage[]) => {
    store.current = next
    setMessages(prev => (same(prev, next) ? prev : next))
  }, [])

  const upsertPinned = useCallback((message: ChatMessage) => {
    setPinned(prev => {
      const rest = prev.filter(p => p.id !== message.id)
      const next = message.pinnedAt && !message.unsent ? [message, ...rest].sort((a, b) => (b.pinnedAt ?? '').localeCompare(a.pinnedAt ?? '')) : rest
      return same(prev, next) ? prev : next
    })
  }, [])

  /** Merges one server-confirmed message (the response to an action) into the timeline. */
  const upsert = useCallback((message: ChatMessage) => {
    const rest = store.current.filter(m => m.id !== message.id && !(message.clientId && m.clientId === message.clientId))
    commit(order([...rest, message]))
    upsertPinned(message)
  }, [commit, upsertPinned])

  const refresh = useCallback(async () => {
    if (!meId || inflight.current) return
    inflight.current = true
    try {
      const payload = (await request()) as ChatResponse
      const incoming = payload.messages
      const oldest = incoming[0]?.createdAt
      const kept = store.current.filter(m => !m.pending && (oldest ? m.createdAt < oldest : false))
      const stillSending = store.current.filter(m => m.pending && !incoming.some(i => i.clientId && i.clientId === m.clientId))
      commit([...kept, ...incoming, ...stillSending])
      if (!olderLoaded.current) { hasMoreRef.current = payload.hasMore; setHasMore(payload.hasMore) }
      setPinned(prev => (same(prev, payload.pinned ?? []) ? prev : payload.pinned ?? []))
      setPresence(payload.presence)
      setStatus('ready'); setError('')

      // First load: remember what existed. Afterwards, anything new that mentions me is reported once.
      if (!seen.current) seen.current = new Set(incoming.map(m => m.id))
      else for (const m of incoming) {
        if (seen.current.has(m.id)) continue
        seen.current.add(m.id)
        if (m.authorId !== meId && !m.unsent && (m.mentions.includes(meId) || m.everyone)) onMentionRef.current?.(m)
      }
      // A brand-new browser starts "caught up" instead of with the whole history unread.
      if (readLoaded.current) setLastRead(prev => prev ?? incoming[incoming.length - 1]?.createdAt ?? '')
    } catch (e) {
      if (!store.current.length) { setStatus(s => (s === 'ready' ? s : 'error')); setError((e as Error).message || 'Could not load the group chat.') }
    } finally { inflight.current = false }
  }, [meId, commit])

  // Read marker (per person, per browser).
  const readKey = `circle:chat-read:${meId}`
  useEffect(() => {
    if (!meId) return
    let stored: string | null = null
    try { stored = window.localStorage.getItem(readKey) } catch { /* storage unavailable */ }
    readLoaded.current = true
    setLastRead(stored)
  }, [meId, readKey])
  useEffect(() => {
    if (lastRead === null) return
    try { window.localStorage.setItem(readKey, lastRead) } catch { /* storage unavailable */ }
  }, [lastRead, readKey])

  // Live sync: poll quickly while the chat is on screen, more gently otherwise, and instantly on focus.
  useEffect(() => {
    if (!meId) return
    let stop = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      await refresh()
      if (stop) return
      timer = setTimeout(tick, document.visibilityState === 'hidden' ? 20000 : activeRef.current ? 2000 : 6000)
    }
    void tick()
    const wake = () => { if (document.visibilityState === 'visible') void refresh() }
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('focus', wake)
    return () => { stop = true; if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', wake); window.removeEventListener('focus', wake) }
  }, [meId, refresh])

  const loadOlder = useCallback(async () => {
    const oldest = store.current.find(m => !m.pending)
    if (!oldest || loadingOlderRef.current || !hasMoreRef.current) return false
    loadingOlderRef.current = true; setLoadingOlder(true)
    try {
      const payload = (await request(undefined, `?${new URLSearchParams({ before: oldest.createdAt })}`)) as ChatResponse
      olderLoaded.current = true
      hasMoreRef.current = payload.hasMore; setHasMore(payload.hasMore)
      const have = new Set(store.current.map(m => m.id))
      commit(order([...store.current, ...payload.messages.filter(m => !have.has(m.id))]))
      return true
    } catch { return false } finally { loadingOlderRef.current = false; setLoadingOlder(false) }
  }, [commit])

  /** Loads earlier pages until the message is in memory (used when jumping to an old reply or pin). */
  const loadUntil = useCallback(async (id: string) => {
    for (let i = 0; i < 12; i++) {
      if (store.current.some(m => m.id === id)) return true
      if (!hasMoreRef.current || !(await loadOlder())) break
    }
    return store.current.some(m => m.id === id)
  }, [loadOlder])

  // ---- sending
  const sendText = useCallback(async (text: string, replyTo?: string) => {
    const clientId = crypto.randomUUID()
    const target = replyTo ? store.current.find(m => m.id === replyTo) : undefined
    const temp: ChatMessage = {
      id: `pending-${clientId}`, clientId, kind: 'text', text, createdAt: new Date().toISOString(), unsent: false, authorId: meId,
      replyTo: target ? previewOf(target) : undefined, mentions: [], everyone: false, reactions: [], pending: 'sending',
    }
    retries.current.set(clientId, { text, replyTo })
    commit(order([...store.current, temp]))
    const markFailed = () => commit(store.current.map(m => (m.clientId === clientId && m.pending ? { ...m, pending: 'failed' as const } : m)))
    try {
      const json = await request({ method: 'POST', body: formOf({ action: 'send', text, replyTo, clientId }) })
      retries.current.delete(clientId)
      upsert(json.message)
    } catch { markFailed() }
  }, [meId, commit, upsert])
  const retrySend = useCallback(async (clientId: string) => {
    const entry = retries.current.get(clientId)
    if (!entry) return
    commit(store.current.map(m => (m.clientId === clientId && m.pending ? { ...m, pending: 'sending' as const } : m)))
    try {
      const json = await request({ method: 'POST', body: formOf({ action: 'send', text: entry.text, replyTo: entry.replyTo, clientId }) })
      retries.current.delete(clientId)
      upsert(json.message)
    } catch { commit(store.current.map(m => (m.clientId === clientId && m.pending ? { ...m, pending: 'failed' as const } : m))) }
  }, [commit, upsert])
  const discardPending = useCallback((clientId: string) => { retries.current.delete(clientId); commit(store.current.filter(m => m.clientId !== clientId || !m.pending)) }, [commit])

  const sendPhoto = useCallback(async ({ file, caption, width, height }: SendPhoto, replyTo?: string) => {
    // Big photos are sent to Google Drive in chunks (Vercel functions reject request bodies over ~4.5 MB).
    const mediaPath = needsDirectUpload(file) ? await uploadDirect(file, 'chat') : undefined
    const json = await request({ method: 'POST', body: formOf({ action: 'send', kind: 'image', file: mediaPath ? undefined : file, mediaPath, text: caption, replyTo, clientId: crypto.randomUUID(), width: width ? String(width) : undefined, height: height ? String(height) : undefined }) })
    upsert(json.message)
  }, [upsert])
  const sendVoice = useCallback(async (voice: SendVoice, replyTo?: string) => {
    const file = new File([voice.blob], voice.fileName, { type: voice.mimeType })
    const json = await request({ method: 'POST', body: formOf({ action: 'send', kind: 'voice', file, durationMs: String(voice.durationMs), waveform: JSON.stringify(voice.waveform), replyTo, clientId: crypto.randomUUID() }) })
    upsert(json.message)
  }, [upsert])
  const createPoll = useCallback(async (poll: { question: string; options: string[]; multiple: boolean }, replyTo?: string) => {
    const json = await request({ method: 'POST', body: formOf({ action: 'create_poll', question: poll.question, option: poll.options, multiple: poll.multiple ? '1' : '0', replyTo, clientId: crypto.randomUUID() }) })
    upsert(json.message)
  }, [upsert])

  // ---- changing existing messages
  const act = useCallback(async (fields: Record<string, string>) => {
    const json = await request({ method: 'POST', body: formOf(fields) })
    if (json.message) upsert(json.message as ChatMessage)
    return json.message as ChatMessage | undefined
  }, [upsert])
  const edit = useCallback((id: string, text: string) => act({ action: 'edit', message: id, text }), [act])
  const unsend = useCallback((id: string) => act({ action: 'unsend', message: id }), [act])
  const pin = useCallback((id: string, pinnedNow: boolean) => act({ action: 'pin', message: id, pinned: pinnedNow ? '1' : '0' }), [act])
  const closePoll = useCallback((id: string, closed: boolean) => act({ action: 'close_poll', message: id, closed: closed ? '1' : '0' }), [act])

  /** Toggles one emoji for me on a message; the chip updates instantly, then the server's answer replaces it. */
  const react = useCallback(async (id: string, emoji: string) => {
    const before = store.current
    commit(store.current.map(m => {
      if (m.id !== id || m.unsent) return m
      const mine = m.reactions.find(r => r.emoji === emoji)?.userIds.includes(meId)
      const reactions = mine
        ? m.reactions.map(r => (r.emoji === emoji ? { ...r, userIds: r.userIds.filter(u => u !== meId) } : r)).filter(r => r.userIds.length)
        : m.reactions.some(r => r.emoji === emoji) ? m.reactions.map(r => (r.emoji === emoji ? { ...r, userIds: [...r.userIds, meId] } : r)) : [...m.reactions, { emoji, userIds: [meId] }]
      return { ...m, reactions }
    }))
    try { upsert((await request({ method: 'POST', body: formOf({ action: 'react', message: id, emoji }) })).message) }
    catch (e) { commit(before); throw e }
  }, [meId, commit, upsert])

  /** Votes (or un-votes) an option with an instant local update of the live results. */
  const vote = useCallback(async (messageId: string, optionId: string) => {
    const before = store.current
    const apply = (poll: ChatPoll): ChatPoll => {
      const had = poll.options.find(o => o.id === optionId)?.voterIds.includes(meId)
      return { ...poll, options: poll.options.map(o => {
        if (o.id === optionId) return { ...o, voterIds: had ? o.voterIds.filter(u => u !== meId) : [...o.voterIds, meId] }
        return !poll.multiple && !had ? { ...o, voterIds: o.voterIds.filter(u => u !== meId) } : o
      }) }
    }
    commit(store.current.map(m => (m.id === messageId && m.poll && !m.poll.closed ? { ...m, poll: apply(m.poll) } : m)))
    try { upsert((await request({ method: 'POST', body: formOf({ action: 'vote', option: optionId }) })).message) }
    catch (e) { commit(before); throw e }
  }, [meId, commit, upsert])

  const typing = useCallback(() => {
    if (!meId || Date.now() - lastTyping.current < 3500) return
    lastTyping.current = Date.now()
    void request({ method: 'POST', body: formOf({ action: 'typing' }) }).catch(() => {})
  }, [meId])

  // ---- unread / mentions
  const unreadMessages = useMemo(() => (lastRead === null ? [] : messages.filter(m => !m.pending && !m.unsent && m.authorId !== meId && m.createdAt > lastRead)), [messages, lastRead, meId])
  const mentionUnread = useMemo(() => unreadMessages.filter(m => m.mentions.includes(meId) || m.everyone), [unreadMessages, meId])
  const markRead = useCallback(() => {
    const last = [...store.current].reverse().find(m => !m.pending)
    if (!last) return
    setLastRead(prev => (prev !== null && prev >= last.createdAt ? prev : last.createdAt))
  }, [])

  // ---- presence (the list re-evaluates on every poll, so "active" and "typing" fade out by themselves)
  const now = Date.now()
  const activeIds = presence.filter(p => p.id !== meId && p.lastSeenAt && now - Date.parse(p.lastSeenAt) < ACTIVE_WINDOW_MS).map(p => p.id)
  const typingIds = presence.filter(p => p.id !== meId && p.typingAt && now - Date.parse(p.typingAt) < TYPING_WINDOW_MS).map(p => p.id)

  return {
    meId, messages, pinned, presence, hasMore, loadingOlder, status, error, lastRead,
    unreadMessages, mentionUnread, unreadCount: unreadMessages.length, mentionCount: mentionUnread.length,
    activeIds, typingIds,
    refresh, loadOlder, loadUntil, markRead,
    sendText, retrySend, discardPending, sendPhoto, sendVoice, createPoll,
    edit, unsend, pin, closePoll, react, vote, typing,
  }
}

export type ChatApi = ReturnType<typeof useChat>
