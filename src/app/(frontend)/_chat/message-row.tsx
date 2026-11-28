'use client'

import { memo, useRef, useState, type ReactNode } from 'react'
import { messageSnippet, splitMessageText, type ChatMessage } from '@/lib/chat-shared'
import { Avatar, Icon } from '../ui'
import type { Person } from '../circle-types'
import { MentionTextarea } from './mention-textarea'
import { PollCard } from './poll'
import { VoiceBubble } from './voice'

export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
export const nameOf = (people: Map<string, Person>, id?: string) => (id && people.get(id)?.name) || 'A friend'

/** Message text with @mentions highlighted (yours stand out more) and links made clickable. */
export function RichText({ text, members, meId }: { text: string; members: Person[]; meId: string }) {
  return <>{splitMessageText(text, members).map((part, i): ReactNode => {
    if (part.type === 'link') return <a key={i} href={part.value} target="_blank" rel="noopener noreferrer" className="break-all underline decoration-[#d9715c]/60 underline-offset-2 hover:decoration-[#d9715c]">{part.value}</a>
    if (part.type === 'mention') {
      const me = part.everyone || part.userId === meId
      return <span key={i} className={`rounded-md px-1 py-px font-semibold ${me ? 'bg-[#f6c85f]/55 text-[#6b4700]' : 'bg-[#f3cfc3]/70 text-[#a54432]'}`}>{part.value}</span>
    }
    return <span key={i}>{part.value}</span>
  })}</>
}

function InlineEdit({ initial, members, allowEmpty, onSave, onCancel }: { initial: string; members: Person[]; allowEmpty: boolean; onSave: (text: string) => Promise<void>; onCancel: () => void }) {
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const trimmed = draft.trim()
  const canSave = !busy && (allowEmpty || trimmed.length > 0) && trimmed !== initial.trim()
  async function save() {
    if (!canSave) { if (trimmed === initial.trim()) onCancel(); return }
    setBusy(true)
    try { await onSave(trimmed) } finally { setBusy(false) }
  }
  return <div className="w-[min(22rem,70vw)] max-w-full">
    <div className="rounded-2xl border-2 border-[#d9715c] bg-white px-3 py-2">
      <MentionTextarea autoFocus label="Edit your message" value={draft} onChange={setDraft} members={members} onSubmit={save} onCancel={onCancel} />
    </div>
    <div className="mt-1 flex items-center justify-end gap-1 text-xs">
      <span className="mr-auto text-[#7a8372]">Esc to cancel · Enter to save</span>
      <button type="button" onClick={onCancel} className="min-h-9 rounded-lg px-3 font-semibold text-[#5c6654] hover:bg-stone-100">Cancel</button>
      <button type="button" onClick={save} disabled={!canSave} className="min-h-9 rounded-lg bg-[#df705a] px-3 font-semibold text-[#231d19] disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
    </div>
  </div>
}

export type MessageRowProps = {
  m: ChatMessage
  meId: string
  people: Map<string, Person>
  members: Person[]
  showName: boolean
  showAvatar: boolean
  groupedTop: boolean
  lastInGroup: boolean
  selected: boolean
  highlighted: boolean
  editing: boolean
  onSelect: (id: string | null) => void
  onReply: (m: ChatMessage) => void
  onJump: (id: string) => void
  onMenu: (m: ChatMessage, kind: 'react' | 'more', rect: DOMRect) => void
  onReact: (id: string, emoji: string) => void
  onOpenImage: (id: string) => void
  onVote: (messageId: string, optionId: string) => void
  onToggleClosed: (m: ChatMessage) => void
  onEditSave: (id: string, text: string) => Promise<void>
  onEditCancel: () => void
  onRetry: (clientId: string) => void
  onDiscard: (clientId: string) => void
}

function RowImpl(p: MessageRowProps) {
  const { m, meId, people, members } = p
  const mine = m.authorId === meId
  const author = people.get(m.authorId)
  const mentionsMe = !mine && !m.unsent && (m.mentions.includes(meId) || m.everyone)
  const [imageFailed, setImageFailed] = useState(false)
  const touch = useRef<{ x: number; y: number; lock: boolean | null } | null>(null)
  const [dx, setDx] = useState(0)
  const interactive = !m.pending && !m.unsent
  const bareImage = m.kind === 'image' && !m.unsent

  const bubbleTone = m.unsent ? 'border border-dashed border-[#d7d2c7] bg-transparent text-[#807a6d]'
    : mentionsMe ? 'bg-[#fff1cf] ring-2 ring-[#f0c25e]'
    : mine ? 'bg-[#f9e5db]' : 'bg-[#f0f3ea]'
  const corner = mine ? (p.lastInGroup ? 'rounded-br-md' : '') : (p.lastInGroup ? 'rounded-bl-md' : '')

  function touchStart(e: React.TouchEvent) { if (interactive && !p.editing) touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, lock: null } }
  function touchMove(e: React.TouchEvent) {
    const t = touch.current
    if (!t) return
    const mx = e.touches[0].clientX - t.x, my = e.touches[0].clientY - t.y
    if (t.lock === null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) t.lock = Math.abs(mx) > Math.abs(my) * 1.4
    if (t.lock) setDx(Math.max(-64, Math.min(64, mx)))
  }
  function touchEnd() {
    const t = touch.current; touch.current = null
    if (t?.lock && Math.abs(dx) >= 44) p.onReply(m)
    setDx(0)
  }

  const reactionSummary = (emoji: string, userIds: string[]) => {
    const names = userIds.map(id => (id === meId ? 'You' : nameOf(people, id)))
    return `${names.join(', ')} reacted with ${emoji}`
  }

  const content = (() => {
    if (m.unsent) return <p className="flex items-center gap-1.5 px-3 py-2 text-sm italic"><Icon name="close" className="h-3.5 w-3.5" />{mine ? 'You unsent a message' : `${nameOf(people, m.authorId).split(' ')[0]} unsent a message`}</p>
    if (p.editing) return <InlineEdit initial={m.text} members={members} allowEmpty={m.kind === 'image'} onSave={text => p.onEditSave(m.id, text)} onCancel={p.onEditCancel} />
    if (m.kind === 'image' && m.media) return <div className="p-1">
      <button type="button" aria-label="Open photo full screen" onClick={e => { e.stopPropagation(); p.onOpenImage(m.id) }} className="block cursor-zoom-in overflow-hidden rounded-xl bg-[#eee8df]">
        {imageFailed
          ? <span className="flex h-40 w-[min(16rem,66vw)] items-center justify-center text-[#846c5c]"><Icon name="photo" className="h-8 w-8" /></span>
          /* eslint-disable-next-line @next/next/no-img-element */
          : <img src={m.media.url} alt={m.text || 'A photo shared in the group chat'} loading="lazy" draggable={false} onError={() => setImageFailed(true)} className="block w-[min(16rem,66vw)] object-cover" style={{ aspectRatio: m.media.width && m.media.height ? String(Math.min(1.8, Math.max(0.6, m.media.width / m.media.height))) : '4 / 3' }} />}
      </button>
      {m.text && <p className="whitespace-pre-wrap break-words px-2 pb-1 pt-2 text-sm leading-relaxed"><RichText text={m.text} members={members} meId={meId} /></p>}
    </div>
    if (m.kind === 'voice' && m.media) return <div className="px-3 py-2"><VoiceBubble media={m.media} mine={mine} /></div>
    if (m.kind === 'poll' && m.poll) return <div className="px-3 py-2.5"><PollCard poll={m.poll} meId={meId} people={people} canClose={m.authorId === meId} onVote={id => p.onVote(m.id, id)} onToggleClosed={() => p.onToggleClosed(m)} /></div>
    return <p className="whitespace-pre-wrap break-words px-3 py-2 text-sm leading-relaxed"><RichText text={m.text} members={members} meId={meId} /></p>
  })()

  const toolBtn = 'flex h-8 w-8 items-center justify-center rounded-full text-[#6c7562] hover:bg-[#eef0e9] hover:text-[#30362f]'
  return <div
    data-msg-id={m.id}
    className={`group relative flex items-end gap-2 rounded-2xl px-1 py-px transition-colors duration-700 ${mine ? 'flex-row-reverse' : ''} ${p.groupedTop ? 'mt-0.5' : 'mt-3.5'} ${p.highlighted ? 'bg-[#fdebd0]' : ''}`}
  >
    {!mine && <div className="w-8 shrink-0 self-end">{p.showAvatar && <Avatar person={author} small />}</div>}
    <div className={`flex min-w-0 max-w-[84%] flex-col ${mine ? 'items-end' : 'items-start'}`}>
      {p.showName && !mine && <span className="mb-0.5 ml-3 text-xs font-semibold text-[#5c6654]">{author?.name ?? 'A friend'}</span>}
      {mentionsMe && <span className="mb-0.5 mr-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#8a5a14]"><Icon name="at" className="h-3 w-3" />{m.everyone && !m.mentions.includes(meId) ? 'Mentioned everyone' : 'Mentioned you'}</span>}
      {mine && m.everyone && !m.unsent && <span className="mb-0.5 mr-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#8a5a14]"><Icon name="at" className="h-3 w-3" />Notified everyone</span>}

      {m.replyTo && !m.unsent && <button
        type="button" onClick={() => p.onJump(m.replyTo!.id)} aria-label={`Replying to ${m.replyTo.unsent ? 'an unsent message' : nameOf(people, m.replyTo.authorId)}. Jump to original message`}
        className={`-mb-2 flex max-w-full items-center gap-2 rounded-2xl border-l-[3px] border-[#d9715c]/70 bg-[#ece9e1] px-3 pb-3.5 pt-1.5 text-left text-xs text-[#5c6654] hover:bg-[#e4e0d6] ${mine ? 'mr-1' : 'ml-1'}`}
      >
        {m.replyTo.imageUrl && /* eslint-disable-next-line @next/next/no-img-element */ <img src={m.replyTo.imageUrl} alt="" className="h-8 w-8 shrink-0 rounded-md object-cover" />}
        <span className="min-w-0"><span className="block truncate font-semibold">{m.replyTo.authorId === meId ? 'You' : nameOf(people, m.replyTo.authorId)}</span><span className={`block truncate ${m.replyTo.unsent ? 'italic' : ''}`}>{messageSnippet(m.replyTo)}</span></span>
      </button>}

      <div className={`relative flex items-center gap-1 ${mine ? 'flex-row-reverse' : ''}`}>
        <div
          onClick={() => { if (interactive && !p.editing) p.onSelect(p.selected ? null : m.id) }}
          onDoubleClick={() => { if (interactive && !p.editing) p.onReact(m.id, '❤️') }}
          onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd} onTouchCancel={touchEnd}
          style={dx ? { transform: `translateX(${dx}px)` } : undefined}
          className={`relative z-[1] min-w-0 touch-pan-y select-text rounded-2xl ${corner} ${bubbleTone} ${dx ? '' : 'transition-transform'} ${m.pending === 'sending' ? 'opacity-60' : ''} ${m.pending === 'failed' ? 'ring-2 ring-[#d9453a]/60' : ''}`}
        >{content}</div>
        {dx !== 0 && <span aria-hidden="true" style={{ opacity: Math.min(1, Math.abs(dx) / 44) }} className={`absolute top-1/2 -translate-y-1/2 text-[#a54432] ${dx > 0 ? 'left-1' : 'right-1'}`}><Icon name="reply" /></span>}

        {interactive && !p.editing && <div role="toolbar" aria-label="Message actions" className={`${p.selected ? 'flex' : 'hidden'} shrink-0 items-center group-focus-within:flex group-hover:flex`}>
          <button type="button" aria-label="React" title="React" className={toolBtn} onClick={e => { e.stopPropagation(); p.onMenu(m, 'react', e.currentTarget.getBoundingClientRect()) }}><Icon name="smile" className="h-[18px] w-[18px]" /></button>
          <button type="button" aria-label="Reply" title="Reply" className={toolBtn} onClick={e => { e.stopPropagation(); p.onReply(m) }}><Icon name="reply" className="h-[18px] w-[18px]" /></button>
          <button type="button" aria-label="More actions" title="More" className={toolBtn} onClick={e => { e.stopPropagation(); p.onMenu(m, 'more', e.currentTarget.getBoundingClientRect()) }}><Icon name="more" className="h-[18px] w-[18px]" /></button>
        </div>}
      </div>

      {m.reactions.length > 0 && !m.unsent && <div className={`relative z-[2] -mt-1.5 flex flex-wrap gap-1 ${mine ? 'justify-end pr-2' : 'pl-2'}`}>
        {m.reactions.map(r => {
          const reacted = r.userIds.includes(meId)
          return <button
            key={r.emoji} type="button" aria-pressed={reacted} title={reactionSummary(r.emoji, r.userIds)}
            aria-label={`${r.emoji} ${r.userIds.length}${reacted ? ', including you' : ''}. ${reacted ? 'Remove your reaction' : 'React too'}`}
            onClick={() => p.onReact(m.id, r.emoji)}
            className={`flex h-7 items-center gap-1 rounded-full border px-2 text-xs shadow-sm transition ${reacted ? 'border-[#d9715c] bg-[#fdf0ea] font-semibold text-[#a54432]' : 'border-[#e3e7dc] bg-white text-[#5c6654] hover:bg-[#f7f9f2]'}`}
          ><span className="text-sm leading-none">{r.emoji}</span><span className="tabular-nums">{r.userIds.length}</span></button>
        })}
      </div>}

      {(p.lastInGroup || m.editedAt || m.pending || p.selected) && <p className={`mt-0.5 flex flex-wrap items-center gap-x-1.5 px-3 text-[11px] text-[#7a8372] ${mine ? 'justify-end' : ''}`}>
        {m.pending === 'failed' ? <>
          <span className="font-semibold text-[#b03a2a]">Not sent</span>
          <button type="button" onClick={() => p.onRetry(m.clientId!)} className="min-h-6 font-semibold text-[#a54432] underline">Retry</button>
          <button type="button" onClick={() => p.onDiscard(m.clientId!)} className="min-h-6 underline">Delete</button>
        </> : m.pending ? <span>Sending…</span> : <>
          <time dateTime={m.createdAt}>{clock(m.createdAt)}</time>
          {m.editedAt && <span title={`Edited ${clock(m.editedAt)}`} className="italic">· Edited</span>}
          {m.pinnedAt && <span className="inline-flex items-center gap-0.5">· <Icon name="pin" className="h-3 w-3" />Pinned</span>}
        </>}
      </p>}
    </div>
  </div>
}

export const MessageRow = memo(RowImpl)
