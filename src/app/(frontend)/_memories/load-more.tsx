'use client'

import { useEffect, useRef } from 'react'
import { button } from '../ui'
import type { MemoryFeed } from './use-memory-feed'

/** Infinite scroll for a memory list: loads the next page when this gets near the screen. The button is the fallback (and the retry). */
export function LoadMore({ feed }: { feed: MemoryFeed }) {
  const ref = useRef<HTMLDivElement>(null)
  const { hasMore, loadMore, items } = feed
  useEffect(() => {
    const node = ref.current
    if (!node || !hasMore || typeof IntersectionObserver === 'undefined') return
    // Re-created after every page, so if the end of the list is still on screen the next page is requested right away.
    const observer = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) void loadMore() }, { rootMargin: '800px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, loadMore, items.length])

  if (!feed.hasMore && !feed.error) return null
  return (
    <div ref={ref} className="mt-6 flex justify-center">
      {feed.error
        ? <button type="button" className={button} onClick={() => void (feed.hasMore ? feed.loadMore() : feed.refresh())}>Couldn’t load memories. Try again</button>
        : <button type="button" disabled={feed.loadingMore} className={`${button} disabled:cursor-wait disabled:opacity-70`} onClick={() => void feed.loadMore()}>{feed.loadingMore ? 'Loading…' : 'Load more memories'}</button>}
    </div>
  )
}
