'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { messageSnippet } from '@/lib/chat-shared'
import { Avatar, Icon } from '../ui'
import type { Person } from '../circle-types'
import { MentionTextarea } from './mention-textarea'
import { RichText, clock, nameOf } from './message-row'
import type { ChatApi } from './use-chat'

/** The compact chat card on Home / Memories: latest messages, who is around, a quick reply, and a way into the full chat. */
export function ChatPreview({ chat, user, members, onOpen, signedIn, onSignIn }: {
  chat: ChatApi
  user: Person | null
  members: Person[]
  /** Opens the full chat, optionally scrolled to a specific message. */
  onOpen: (messageId?: string) => void
  signedIn: boolean
  onSignIn: () => void
}) {
  const [draft, setDraft] = useState('')
  const people = useMemo(() => new Map<string, Person>([...members, ...(user ? [user] : [])].map(p => [String(p.id), p])), [members, user])
  const others = members.filter(p => String(p.id) !== chat.meId)
  const recent = chat.messages.slice(-5)
  const active = chat.activeIds.map(id => people.get(id)).filter((p): p is Person => !!p)
  const typing = chat.typingIds.map(id => people.get(id)?.name.split(' ')[0]).filter(Boolean)
  const sending = useRef(false)
  const listRef = useRef<HTMLDivElement>(null)
  const newest = recent[recent.length - 1]
  // Keep the newest message in view as the conversation moves.
  useEffect(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight }, [newest?.id, newest?.reactions.length, newest?.unsent])

  function send() {
    const text = draft.trim()
    if (!text || sending.current) return
    sending.current = true
    setDraft('')
    void chat.sendText(text).finally(() => { sending.current = false })
  }

  return <section aria-label="The group chat" className="flex flex-col overflow-hidden rounded-2xl border border-[#dfe5d5] bg-white">
    <div className="flex items-center justify-between gap-2 border-b border-[#e8ecdf] px-5 py-3.5">
      <button type="button" onClick={() => onOpen()} className="flex min-h-11 min-w-0 items-center gap-2 text-left">
        <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#edf1e6] text-[#687c54]"><Icon name="chat" className="h-4 w-4" />
          {chat.unreadCount > 0 && <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#d9715c] px-1 text-[11px] font-bold text-white" aria-label={`${chat.unreadCount} unread`}>{chat.unreadCount > 99 ? '99+' : chat.unreadCount}</span>}
        </span>
        <span className="min-w-0"><span className="block font-heading text-base font-bold">The group chat</span><span className="flex items-center gap-1.5 truncate text-xs text-[#6c7562]">{active.length ? <><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#6c8656]" />{active.length} active now</> : 'Just us'}</span></span>
      </button>
      {active.length > 0 && <span className="flex -space-x-2" aria-hidden="true">{active.slice(0, 3).map(p => <span key={p.id} className="rounded-full ring-2 ring-white"><Avatar person={p} tiny /></span>)}</span>}
      <button type="button" aria-label="Open the group chat" title="Open the group chat" className="flex h-11 w-11 shrink-0 items-center justify-center text-[#79866d] hover:text-[#30362f]" onClick={() => onOpen()}><Icon name="arrow" className="h-4 w-4" /></button>
    </div>

    <div ref={listRef} className="h-[284px] overflow-y-auto p-4">
      {!signedIn ? <div className="flex h-full flex-col items-center justify-center text-center"><Icon name="chat" className="mb-3 h-7 w-7 text-[#b16e51]" /><h3 className="text-sm font-semibold">The best kind of group chat.</h3><button className="mt-3 min-h-11 text-sm font-semibold text-[#a54b36]" onClick={onSignIn}>Sign in to say hello →</button></div>
        : chat.status === 'error' && !recent.length ? <p role="alert" className="rounded-xl bg-[#f7dfd8] p-3 text-sm text-[#7e2f20]">{chat.error}</p>
        : recent.length ? <ul className="space-y-1">
          {recent.map(m => {
            const author = people.get(m.authorId)
            const mentioned = !m.unsent && m.authorId !== chat.meId && (m.mentions.includes(chat.meId) || m.everyone)
            return <li key={m.clientId ?? m.id}><button type="button" onClick={() => onOpen(m.id)} className={`flex w-full items-start gap-2.5 rounded-xl px-2 py-2 text-left hover:bg-[#f5f7f0] ${mentioned ? 'bg-[#fff6dc]' : ''}`} aria-label={`${nameOf(people, m.authorId)}: ${messageSnippet(m)}. Open in the group chat`}>
              <Avatar person={author} small />
              <span className="min-w-0 flex-1"><span className="flex items-baseline gap-2"><span className="truncate text-xs font-semibold">{m.authorId === chat.meId ? 'You' : author?.name ?? 'A friend'}</span><time dateTime={m.createdAt} className="shrink-0 text-[11px] text-[#707b65]">{m.pending ? 'Sending…' : clock(m.createdAt)}</time></span>
                <span className={`line-clamp-2 break-words text-sm ${m.unsent ? 'italic text-[#807a6d]' : ''}`}>{m.kind === 'text' && !m.unsent ? <RichText text={m.text} members={members} meId={chat.meId} /> : messageSnippet(m)}</span>
                {m.reactions.length > 0 && <span className="mt-0.5 flex gap-1 text-xs">{m.reactions.slice(0, 4).map(r => <span key={r.emoji} className="rounded-full bg-[#f5f1ea] px-1.5">{r.emoji} {r.userIds.length}</span>)}</span>}
              </span></button></li>
          })}
        </ul>
        : <div className="flex h-full flex-col items-center justify-center text-center">
          <div className="relative mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-[#f2e9de]"><Icon name="chat" className="h-7 w-7 text-[#b16e51]" /><span className="absolute bottom-0 right-0 h-4 w-4 rounded-full border-[3px] border-white bg-[#9eb186]" /></div>
          <h3 className="text-sm font-semibold">The best kind of group chat.</h3>
          <p className="mt-2 max-w-[210px] text-sm leading-relaxed text-[#727b68]">Inside jokes, weekend plans, and all the “you had to be there” moments.</p>
        </div>}
    </div>

    {signedIn && <div className="border-t border-[#e7ebdf] p-3">
      {typing.length > 0 && <p role="status" className="mb-2 px-1 text-xs text-[#677956]">{typing.length === 1 ? `${typing[0]} is typing…` : 'Several friends are typing…'}</p>}
      <div className="flex items-end gap-2">
        <div className="flex min-h-11 min-w-0 flex-1 items-center rounded-3xl border border-[#e3e8da] bg-[#fafbf7] px-4 py-2 focus-within:border-[#d7715e]">
          <MentionTextarea label="Write a group message" placeholder="A little hello goes a long way…" value={draft} members={others} onChange={v => { setDraft(v); if (v.trim()) chat.typing() }} onSubmit={send} />
        </div>
        <button type="button" aria-label="Send message" onClick={send} disabled={!draft.trim()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#df705a] text-white hover:bg-[#d96049] disabled:bg-stone-200 disabled:text-stone-400"><Icon name="send" className="h-5 w-5" /></button>
      </div>
      <button type="button" onClick={() => onOpen()} className="mt-1 flex min-h-11 w-full items-center justify-center gap-2 text-sm font-semibold text-[#667957] hover:text-[#30362f]">Open the full chat<Icon name="arrow" className="h-4 w-4" /></button>
    </div>}
  </section>
}
