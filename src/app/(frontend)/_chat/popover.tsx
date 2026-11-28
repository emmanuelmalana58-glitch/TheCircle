'use client'

import { useEffect, type ReactNode } from 'react'

/**
 * A small floating panel anchored to a button. It is `position: fixed` (so scrolling lists never clip it),
 * opens above the anchor when there is room and below otherwise, stays inside the screen and closes on
 * Esc or an outside click.
 */
export function Popover({ rect, width, height = 260, label, onClose, children }: { rect: DOMRect; width: number; height?: number; label: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])
  const vw = typeof window === 'undefined' ? 1024 : window.innerWidth
  const vh = typeof window === 'undefined' ? 768 : window.innerHeight
  const w = Math.min(width, vw - 16)
  const left = Math.min(Math.max(8, rect.left + rect.width / 2 - w / 2), vw - w - 8)
  const above = rect.top > height + 16 || rect.top > vh - rect.bottom
  const style = above ? { left, width: w, bottom: vh - rect.top + 8, maxHeight: Math.max(160, rect.top - 16) } : { left, width: w, top: rect.bottom + 8, maxHeight: Math.max(160, vh - rect.bottom - 16) }
  return <>
    <button type="button" aria-label="Close menu" tabIndex={-1} className="fixed inset-0 z-[64] cursor-default" onClick={onClose} />
    <div role="menu" aria-label={label} style={style} className="fixed z-[65] overflow-y-auto rounded-2xl border border-[#e5e3de] bg-white p-1.5 shadow-xl">{children}</div>
  </>
}
