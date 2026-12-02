'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Memory } from '../circle-types'

/**
 * A growing list (newest added first unless a `sort` is given) of memories (the whole feed, one album, or the album picker). It loads one page at a time from
 * /circle-api and keeps every page you've scrolled through, so the feed has no upper limit and nothing is ever dropped.
 * While enabled it re-fetches only the newest page every few seconds and merges it in (like the group chat does), so new
 * uploads show up and deletions disappear without throwing away the older pages already on screen.
 */
type Page = { memories: Memory[]; hasMore: boolean; nextCursor: string | null; total?: number }
type State = { items: Memory[]; hasMore: boolean; total: number | null; loaded: boolean }

export type MemoryFeed = {
  items: Memory[]
  /** Number of memories matching the current filter, as counted by the server (not just the ones loaded so far). */
  total: number | null
  hasMore: boolean
  /** False until the first page has arrived. */
  loaded: boolean
  loadingMore: boolean
  error: boolean
  loadMore: () => Promise<void>
  refresh: () => Promise<void>
  /** Re-reads one loaded memory (e.g. its heart count after a reaction). */
  refreshOne: (id: string) => Promise<void>
  /** Drops a memory from the loaded list right away (after the person deletes it). */
  remove: (id: string) => void
}

const POLL_MS = 7000
export type MemorySort = 'added_desc' | 'added_asc' | 'taken_desc' | 'taken_asc'
const INITIAL: State = { items: [], hasMore: false, total: null, loaded: false }

/** Sortable key. Postgres trims trailing zeros of the fraction (".12345"), so it is padded to 6 digits before comparing as text. */
const created = (m: Memory) => `${(m.createdAt ?? '').replace(/(\.\d+)?(Z|[+-]\d{2}:\d{2})$/, (_all, frac: string | undefined, zone: string) => `${`${frac ?? '.'}000000`.slice(0, 7)}${zone}`)}|${m.id}`
/** Position key: compares as text in the direction the sort runs ("taken" sorts lead with the memory's own date). */
const keyOf = (m: Memory, sort: MemorySort) => (sort.startsWith('taken') ? `${m.date}~${created(m)}` : created(m))
const cursorOf = (m: Memory, sort: MemorySort) => `${sort.startsWith('taken') ? `${m.date}~` : ''}${m.createdAt}|${m.id}`

export function useMemoryFeed({ enabled, type, q = '', album, author, sort = 'added_desc' }: { enabled: boolean; type?: 'photo' | 'video'; q?: string; album?: string | null; author?: string | null; sort?: MemorySort }): MemoryFeed {
  const [state, setState] = useState<State>(INITIAL)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState(false)
  const stateRef = useRef(state)
  const generation = useRef(0)
  const loadingMoreRef = useRef(false)
  const keyRef = useRef<string | null>(null)
  useEffect(() => { stateRef.current = state }, [state])

  const url = useCallback((extra: Record<string, string> = {}) => {
    const params = new URLSearchParams({ memories: '1', ...extra })
    if (type) params.set('type', type)
    if (q) params.set('q', q)
    if (album) params.set('album', album)
    if (author) params.set('author', author)
    if (sort !== 'added_desc') params.set('sort', sort)
    return `/circle-api?${params}`
  }, [type, q, album, author, sort])
  const key = url()

  const refresh = useCallback(async () => {
    if (!enabled) return
    const gen = generation.current
    try {
      const res = await fetch(key)
      if (!res.ok) throw new Error('load failed')
      const page: Page = await res.json()
      if (gen !== generation.current) return
      setError(false)
      setState(prev => {
        // The newest page replaces the top of the list; older pages you already scrolled through are kept underneath it.
        const last = page.memories[page.memories.length - 1]
        const asc = sort.endsWith('_asc')
        const older = page.hasMore && last ? prev.items.filter(m => (asc ? keyOf(m, sort) > keyOf(last, sort) : keyOf(m, sort) < keyOf(last, sort))) : []
        return { items: [...page.memories, ...older], hasMore: older.length ? prev.hasMore : page.hasMore, total: page.total ?? prev.total, loaded: true }
      })
    } catch {
      if (gen === generation.current) setError(true)
    }
  }, [enabled, key, sort])

  const loadMore = useCallback(async () => {
    const current = stateRef.current
    if (!enabled || loadingMoreRef.current || !current.hasMore || !current.items.length) return
    const gen = generation.current
    loadingMoreRef.current = true
    setLoadingMore(true)
    try {
      const res = await fetch(url({ before: cursorOf(current.items[current.items.length - 1], sort) }))
      if (!res.ok) throw new Error('load failed')
      const page: Page = await res.json()
      if (gen !== generation.current) return
      setError(false)
      setState(prev => {
        const seen = new Set(prev.items.map(m => String(m.id)))
        return { ...prev, items: [...prev.items, ...page.memories.filter(m => !seen.has(String(m.id)))], hasMore: page.hasMore }
      })
    } catch {
      if (gen === generation.current) setError(true)
    } finally {
      loadingMoreRef.current = false
      setLoadingMore(false)
    }
  }, [enabled, url, sort])

  const refreshOne = useCallback(async (id: string) => {
    if (!stateRef.current.items.some(m => String(m.id) === id)) return
    try {
      const res = await fetch(`/circle-api?${new URLSearchParams({ memories: '1', ids: id })}`)
      if (!res.ok) return
      const page: Page = await res.json()
      const fresh = page.memories[0]
      if (fresh) setState(prev => ({ ...prev, items: prev.items.map(m => (String(m.id) === id ? fresh : m)) }))
    } catch { /* the next poll will catch up */ }
  }, [])

  const remove = useCallback((id: string) => {
    setState(prev => (prev.items.some(m => String(m.id) === id) ? { ...prev, items: prev.items.filter(m => String(m.id) !== id), total: prev.total === null ? null : Math.max(0, prev.total - 1) } : prev))
  }, [])

  useEffect(() => {
    // A different filter (tab, search text, album) is a different list: start it from scratch and ignore answers still in flight.
    if (keyRef.current !== key) {
      keyRef.current = key
      generation.current += 1
      loadingMoreRef.current = false
      setLoadingMore(false)
      setState(INITIAL)
      setError(false)
    }
    if (!enabled) return
    void refresh()
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void refresh() }, POLL_MS)
    return () => clearInterval(timer)
  }, [enabled, key, refresh])

  return { items: state.items, total: state.total, hasMore: state.hasMore, loaded: state.loaded, loadingMore, error, loadMore, refresh, refreshOne, remove }
}
