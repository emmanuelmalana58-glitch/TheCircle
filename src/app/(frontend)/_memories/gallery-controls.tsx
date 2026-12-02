'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, type IconName } from '../ui'
import type { MemorySort } from './use-memory-feed'

export type ViewSize = 'small' | 'medium' | 'large'

const SIZES: { value: ViewSize; label: string; icon: IconName }[] = [
  { value: 'small', label: 'Small icons', icon: 'viewSmall' },
  { value: 'medium', label: 'Medium icons', icon: 'viewMedium' },
  { value: 'large', label: 'Large icons', icon: 'viewLarge' },
]
export const SORTS: { value: MemorySort; label: string; short: string }[] = [
  { value: 'added_desc', label: 'Date added · newest first', short: 'Added · newest' },
  { value: 'added_asc', label: 'Date added · oldest first', short: 'Added · oldest' },
  { value: 'taken_desc', label: 'Memory date · newest first', short: 'Memory · newest' },
  { value: 'taken_asc', label: 'Memory date · oldest first', short: 'Memory · oldest' },
]

/** A choice remembered in this browser only. Starts at the default (so the server and first client render agree), then restores the saved value. */
export function useStoredChoice<T extends string>(key: string, fallback: T, allowed: readonly T[]) {
  const [value, setValue] = useState<T>(fallback)
  useEffect(() => {
    try { const saved = window.localStorage.getItem(key); if (saved && (allowed as readonly string[]).includes(saved)) setValue(saved as T) } catch { /* storage can be blocked */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const set = (next: T) => { setValue(next); try { window.localStorage.setItem(key, next) } catch { /* ignore */ } }
  return [value, set] as const
}

const SELECT_BTN = (selecting: boolean) => `inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border px-4 text-sm font-semibold ${selecting ? 'border-[#d9715c] bg-[#f9e6df] text-[#a54432]' : 'border-[#e4e7de] bg-white text-[#465c36] hover:bg-[#edf0e7]'}`

/**
 * In-page underline tabs (All / Photos / Videos / Albums / By Uploader) on a subtle full-width bottom border, with the utility
 * controls (`right`: sort, view size, Select, or "+ New album") on the same row from the sm breakpoint up. On phones the tabs
 * stay one swipeable row and the controls sit on their own row underneath.
 */
export function MemoryTabs({ tabs, tab, onTab, right }: { tabs: string[]; tab: string; onTab: (t: string) => void; right?: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ start: false, end: false })
  const measure = () => {
    const el = scroller.current
    if (el) setEdges({ start: el.scrollLeft > 4, end: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 })
  }
  useEffect(() => {
    measure()
    const el = scroller.current
    el?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' })
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [tab, tabs.length])
  const fade = edges.start && edges.end ? 'linear-gradient(to right, transparent, #000 28px, #000 calc(100% - 28px), transparent)'
    : edges.end ? 'linear-gradient(to right, #000 calc(100% - 28px), transparent)'
    : edges.start ? 'linear-gradient(to right, transparent, #000 28px)' : undefined
  return (
    <div className="mb-5 sm:flex sm:items-center sm:justify-between sm:gap-4 sm:border-b sm:border-[#e4e7de]">
      <div className="min-w-0 border-b border-[#e4e7de] sm:border-b-0">
        <div ref={scroller} role="tablist" aria-label="Memory type" onScroll={measure}
          style={fade ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
          className="flex snap-x snap-proximity items-stretch gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:gap-2">
          {tabs.map(t => {
            const active = tab === t
            return (
              <button key={t} type="button" role="tab" aria-selected={active} onClick={() => onTab(t)}
                className={`relative min-h-12 shrink-0 snap-start whitespace-nowrap px-3 text-sm transition-colors after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#bccaa8] ${active ? 'font-semibold text-[#465c36] after:bg-[#465c36]' : 'text-[#70776a] after:bg-transparent hover:text-[#465c36] hover:after:bg-[#d6dfc8]'}`}>{t}</button>
            )
          })}
        </div>
      </div>
      {right ? <div className="flex shrink-0 items-center gap-2 py-3 sm:justify-end sm:py-0">{right}</div> : null}
    </div>
  )
}

/** "+ New album": only handed to the tab bar while the Albums tab is showing. */
export function NewAlbumButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="New album" className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-[#e4e7de] bg-white px-4 text-sm font-semibold text-[#a54432] hover:bg-[#f9e6df]">
      <Icon name="plus" className="h-4 w-4" />New album
    </button>
  )
}

/** Layout + sort, shown as a bottom sheet on phones so the toolbar itself stays a single row. */
function ViewSheet({ size, onSize, sort, onSort, onClose }: { size: ViewSize; onSize: (s: ViewSize) => void; sort: MemorySort; onSort: (s: MemorySort) => void; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-[#242321]/40 backdrop-blur-sm sm:hidden" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label="Layout and sort" className="max-h-[85vh] w-full overflow-y-auto rounded-t-3xl bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 shadow-xl">
        <div aria-hidden="true" className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#d9ddd0]" />
        <div className="mb-4 flex items-center justify-between"><h2 className="font-heading text-lg font-bold">Layout &amp; sort</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-full bg-stone-100"><Icon name="close" /></button></div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-[1.2px] text-[#727b69]">Layout</p>
        <div role="group" aria-label="Icon size" className="mb-5 grid grid-cols-3 gap-2">
          {SIZES.map(s => (
            <button key={s.value} type="button" aria-pressed={size === s.value} onClick={() => onSize(s.value)}
              className={`flex min-h-16 flex-col items-center justify-center gap-1 rounded-xl border text-xs font-semibold ${size === s.value ? 'border-[#bccaa8] bg-[#e8eddf] text-[#465c36]' : 'border-[#e4e7de] text-[#70776a]'}`}>
              <Icon name={s.icon} className="h-5 w-5" />{s.label.replace(' icons', '')}
            </button>
          ))}
        </div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-[1.2px] text-[#727b69]">Sort by</p>
        <div role="radiogroup" aria-label="Sort by" className="space-y-1">
          {SORTS.map(s => (
            <button key={s.value} type="button" role="radio" aria-checked={sort === s.value} onClick={() => { onSort(s.value); onClose() }}
              className={`flex min-h-12 w-full items-center justify-between rounded-xl px-4 text-left text-sm ${sort === s.value ? 'bg-[#e8eddf] font-semibold text-[#465c36]' : 'text-[#4f574a] hover:bg-[#edf0e7]'}`}>
              {s.label}{sort === s.value && <Icon name="check" className="h-4 w-4" />}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

/** Sort by + icon-size toggle + Select, meant for the right side of the tab bar. Phones get one tidy row (View + Select); wider screens keep everything inline. */
export function GalleryToolbar({ size, onSize, sort, onSort, selecting, onToggleSelect }: {
  size: ViewSize; onSize: (s: ViewSize) => void; sort: MemorySort; onSort: (s: MemorySort) => void; selecting: boolean; onToggleSelect: () => void
}) {
  const [sheet, setSheet] = useState(false)
  const current = SIZES.find(s => s.value === size) ?? SIZES[1]
  const currentSort = SORTS.find(s => s.value === sort) ?? SORTS[0]
  return (
    <>
      <div className="flex w-full items-center gap-2 sm:hidden">
        <button type="button" aria-haspopup="dialog" aria-expanded={sheet} onClick={() => setSheet(true)}
          className="inline-flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-[#e4e7de] bg-white px-3 text-left text-sm text-[#465c36]">
          <Icon name={current.icon} className="h-4 w-4" />
          <span className="min-w-0 flex-1 truncate font-semibold">{currentSort.short}</span>
          <Icon name="down" className="h-4 w-4 text-[#70776a]" />
        </button>
        <button type="button" aria-pressed={selecting} onClick={onToggleSelect} className={SELECT_BTN(selecting)}>
          <Icon name="check" className="h-4 w-4" />{selecting ? 'Done' : 'Select'}
        </button>
      </div>
      {sheet && <ViewSheet size={size} onSize={onSize} sort={sort} onSort={onSort} onClose={() => setSheet(false)} />}

      <div className="hidden items-center gap-2 sm:flex">
        <label className="relative inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#e4e7de] bg-white pl-3 pr-2 text-sm text-[#465c36]">
          <Icon name="sort" className="h-4 w-4" /><span>Sort by</span>
          <select aria-label="Sort by" value={sort} onChange={e => onSort(e.target.value as MemorySort)} className="min-h-10 max-w-[13.5rem] cursor-pointer bg-transparent pr-1 text-sm font-semibold outline-none">
            {SORTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
        <div role="group" aria-label="Icon size" className="inline-flex rounded-xl border border-[#e4e7de] bg-white p-1">
          {SIZES.map(s => (
            <button key={s.value} type="button" aria-pressed={size === s.value} aria-label={s.label} title={s.label} onClick={() => onSize(s.value)}
              className={`flex h-9 w-9 items-center justify-center rounded-lg ${size === s.value ? 'bg-[#e8eddf] text-[#465c36]' : 'text-[#70776a] hover:bg-[#edf0e7]'}`}>
              <Icon name={s.icon} className="h-4 w-4" />
            </button>
          ))}
        </div>
        <button type="button" aria-pressed={selecting} onClick={onToggleSelect} className={SELECT_BTN(selecting)}>
          <Icon name="check" className="h-4 w-4" />{selecting ? 'Done' : 'Select'}
        </button>
      </div>
    </>
  )
}

/** Sticky bar shown while selecting: count, select all / clear, bulk download and delete. Stays on one row on phones (Download/Delete collapse to icons). */
export function SelectionBar({ count, loaded, hasMore, ownedCount, busy, onSelectAll, onClear, onDownload, onDelete, onExit }: {
  count: number; loaded: number; hasMore: boolean; ownedCount: number; busy: boolean
  onSelectAll: () => void; onClear: () => void; onDownload: () => void; onDelete: () => void; onExit: () => void
}) {
  const allLoaded = count >= loaded && loaded > 0
  const pill = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40'
  const iconPill = `${pill} max-sm:w-11 sm:px-4`
  return (
    <div role="region" aria-label="Selection actions" className="sticky top-2 z-30 mb-5 flex items-center gap-1 rounded-2xl border border-[#dfe4d5] bg-white/95 p-1.5 shadow-md backdrop-blur sm:flex-wrap sm:gap-2 sm:p-2">
      <button type="button" aria-label="Exit selection" onClick={onExit} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl hover:bg-[#edf0e7]"><Icon name="close" className="h-5 w-5" /></button>
      <p aria-live="polite" className="mr-auto min-w-0 truncate text-sm font-semibold">{count ? `${count} selected` : 'Select memories'}</p>
      <button type="button" onClick={allLoaded ? onClear : onSelectAll} disabled={!loaded} className={`${pill} shrink-0 px-3 text-[#465c36] hover:bg-[#edf0e7] sm:px-4`}>
        {allLoaded ? 'Clear' : <><span className="sm:hidden">All</span><span className="hidden sm:inline">{hasMore ? `Select all ${loaded} loaded` : 'Select all'}</span></>}
      </button>
      <button type="button" aria-label="Download selected" onClick={onDownload} disabled={!count || busy} className={`${iconPill} shrink-0 bg-[#e8eddf] text-[#465c36] hover:bg-[#dde5d0]`}><Icon name="download" className="h-4 w-4" /><span className="hidden sm:inline">Download</span></button>
      <button type="button" aria-label={`Delete selected${ownedCount && ownedCount !== count ? ` (${ownedCount})` : ''}`} onClick={onDelete} disabled={!ownedCount || busy} title={count && !ownedCount ? 'You can only delete memories you shared' : undefined} className={`${iconPill} shrink-0 bg-[#f9e6df] text-[#a34230] hover:bg-[#f5d6cb]`}><Icon name="trash" className="h-4 w-4" /><span className="hidden sm:inline">Delete{ownedCount && ownedCount !== count ? ` (${ownedCount})` : ''}</span></button>
    </div>
  )
}
