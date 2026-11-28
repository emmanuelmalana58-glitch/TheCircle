'use client'

import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { Avatar, Icon } from '../ui'
import type { Person } from '../circle-types'

export type MentionTextareaHandle = { focus: () => void; insertMention: (username: string) => void; element: () => HTMLTextAreaElement | null }

type Option = { key: string; label: string; sub: string; insert: string; person?: Person; everyone?: boolean }

const TRIGGER = /(^|[\s(\[{"'])@([A-Za-z0-9_.-]*)$/

/**
 * A growing textarea with an `@` autocomplete: type "@" to pick a circle member (or @everyone).
 * ↑/↓ move, Enter/Tab insert, Esc closes. Enter sends (Shift+Enter = new line) except on touch screens,
 * where Enter adds a new line and the Send button sends.
 */
export const MentionTextarea = forwardRef<MentionTextareaHandle, {
  value: string
  onChange: (value: string) => void
  members: Person[]
  placeholder?: string
  label: string
  onSubmit?: () => void
  onCancel?: () => void
  onPaste?: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void
  autoFocus?: boolean
  className?: string
  maxLength?: number
  allowEveryone?: boolean
}>(function MentionTextarea({ value, onChange, members, placeholder, label, onSubmit, onCancel, onPaste, autoFocus, className = '', maxLength = 2000, allowEveryone = true }, ref) {
  const el = useRef<HTMLTextAreaElement>(null)
  const listId = useId()
  const [query, setQuery] = useState<{ start: number; text: string } | null>(null)
  const [dismissed, setDismissed] = useState<number | null>(null)
  const [active, setActive] = useState(0)
  const [anchor, setAnchor] = useState<{ left: number; width: number; top: number; bottom: number } | null>(null)

  const options: Option[] = (() => {
    if (!query) return []
    const q = query.text.toLowerCase()
    const out: Option[] = []
    if (allowEveryone && 'everyone'.startsWith(q)) out.push({ key: 'everyone', label: 'everyone', sub: 'Notify the whole circle', insert: 'everyone', everyone: true })
    for (const p of members) {
      const words = p.name.toLowerCase().split(/\s+/)
      if (!q || p.username.toLowerCase().startsWith(q) || words.some(w => w.startsWith(q)) || p.name.toLowerCase().startsWith(q)) out.push({ key: String(p.id), label: p.name, sub: `@${p.username}`, insert: p.username, person: p })
    }
    return out.slice(0, 6)
  })()
  const open = !!query && options.length > 0 && dismissed !== query.start

  // Grow with the content (up to ~6 lines).
  useLayoutEffect(() => {
    const t = el.current
    if (!t) return
    t.style.height = 'auto'
    t.style.height = `${Math.min(t.scrollHeight, 144)}px`
  }, [value])

  // The list is position: fixed so it is never clipped by a scrolling parent; place it above the field if there is room.
  useLayoutEffect(() => {
    if (!open || !el.current) return
    const r = el.current.getBoundingClientRect()
    setAnchor({ left: Math.max(8, r.left), width: Math.min(Math.max(r.width, 240), window.innerWidth - 16), top: r.top, bottom: r.bottom })
  }, [open, value, query])

  const detect = useCallback(() => {
    const t = el.current
    if (!t || t.selectionStart !== t.selectionEnd) { setQuery(null); return }
    const before = t.value.slice(0, t.selectionStart)
    const m = TRIGGER.exec(before)
    setQuery(m ? { start: before.length - m[2].length - 1, text: m[2] } : null)
    setActive(0)
  }, [])

  const insert = useCallback((username: string, from?: number) => {
    const t = el.current
    if (!t) return
    const caret = t.selectionStart
    const start = from ?? caret
    const next = `${value.slice(0, start)}@${username} ${value.slice(caret)}`.slice(0, maxLength + 40)
    onChange(next)
    setQuery(null)
    const pos = start + username.length + 2
    requestAnimationFrame(() => { t.focus(); t.setSelectionRange(pos, pos) })
  }, [value, onChange, maxLength])

  useImperativeHandle(ref, () => ({
    focus: () => el.current?.focus(),
    element: () => el.current,
    insertMention: username => {
      const t = el.current
      const at = t ? t.selectionStart : value.length
      const needsSpace = at > 0 && !/\s$/.test(value.slice(0, at))
      const next = `${value.slice(0, at)}${needsSpace ? ' ' : ''}@${username} ${value.slice(at)}`
      onChange(next)
      const pos = at + (needsSpace ? 1 : 0) + username.length + 2
      requestAnimationFrame(() => { t?.focus(); t?.setSelectionRange(pos, pos) })
    },
  }), [value, onChange])

  useEffect(() => { if (autoFocus) { const t = el.current; t?.focus(); t?.setSelectionRange(t.value.length, t.value.length) } }, [autoFocus])

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => (i + 1) % options.length); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => (i - 1 + options.length) % options.length); return }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insert(options[active].insert, query!.start); return }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDismissed(query!.start); return }
    }
    if (e.key === 'Escape' && onCancel) { e.preventDefault(); onCancel(); return }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && onSubmit && !window.matchMedia('(pointer: coarse)').matches) { e.preventDefault(); onSubmit() }
  }

  const above = anchor ? anchor.top > 220 : true
  return <>
    <textarea
      ref={el} rows={1} value={value} maxLength={maxLength} placeholder={placeholder} aria-label={label}
      role="combobox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-autocomplete="list" aria-activedescendant={open ? `${listId}-${active}` : undefined}
      className={`block w-full resize-none bg-transparent text-sm leading-6 outline-none ${className}`}
      onChange={e => { onChange(e.target.value); detect() }}
      onKeyDown={onKeyDown}
      onKeyUp={e => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) detect() }}
      onClick={detect}
      onBlur={() => setTimeout(() => setQuery(null), 120)}
      onPaste={onPaste}
    />
    {open && anchor && <ul
      id={listId} role="listbox" aria-label="Mention a friend"
      style={{ position: 'fixed', left: anchor.left, width: anchor.width, ...(above ? { bottom: window.innerHeight - anchor.top + 8 } : { top: anchor.bottom + 8 }) }}
      className="z-[65] max-h-64 overflow-y-auto rounded-2xl border border-[#e5e3de] bg-white p-1.5 shadow-xl"
    >
      {options.map((o, i) => <li key={o.key} id={`${listId}-${i}`} role="option" aria-selected={i === active}>
        <button
          type="button" tabIndex={-1}
          onMouseDown={e => e.preventDefault()}
          onMouseEnter={() => setActive(i)}
          onClick={() => insert(o.insert, query!.start)}
          className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 text-left ${i === active ? 'bg-[#f9e6df]' : 'hover:bg-[#f5f7f0]'}`}
        >
          {o.everyone ? <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#d9715c] text-white"><Icon name="users" className="h-4 w-4" /></span> : <Avatar person={o.person} small />}
          <span className="min-w-0"><span className="block truncate text-sm font-semibold text-[#30362f]">{o.everyone ? '@everyone' : o.label}</span><span className="block truncate text-xs text-[#6c7562]">{o.sub}</span></span>
        </button>
      </li>)}
    </ul>}
  </>
})
