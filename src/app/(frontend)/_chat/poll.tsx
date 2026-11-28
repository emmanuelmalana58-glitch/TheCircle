'use client'

import { useState } from 'react'
import type { ChatPoll } from '@/lib/chat-shared'
import { Avatar, Icon, Modal, button, input } from '../ui'
import type { Person } from '../circle-types'

/** An interactive poll: tap an option to vote (tap again to take it back), results update live. */
export function PollCard({ poll, meId, people, canClose, onVote, onToggleClosed }: {
  poll: ChatPoll
  meId: string
  people: Map<string, Person>
  canClose: boolean
  onVote: (optionId: string) => void
  onToggleClosed: () => void
}) {
  const voters = new Set(poll.options.flatMap(o => o.voterIds))
  const totalVotes = poll.options.reduce((n, o) => n + o.voterIds.length, 0)
  const top = Math.max(0, ...poll.options.map(o => o.voterIds.length))
  return <div className="w-[17rem] max-w-full" role="group" aria-label={`Poll: ${poll.question}`}>
    <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[1.2px] text-[#7b6a52]"><Icon name="poll" className="h-3.5 w-3.5" />Poll{poll.closed ? ' · ended' : poll.multiple ? ' · pick any' : ' · pick one'}</p>
    <p className="mb-2.5 mt-1 break-words text-[15px] font-semibold leading-snug text-[#30362f]">{poll.question}</p>
    <ul className="space-y-1.5">
      {poll.options.map(o => {
        const mine = o.voterIds.includes(meId)
        const pct = totalVotes ? Math.round((o.voterIds.length / totalVotes) * 100) : 0
        const leading = poll.closed && top > 0 && o.voterIds.length === top
        return <li key={o.id}>
          <button
            type="button" aria-pressed={mine} disabled={poll.closed} onClick={() => onVote(o.id)}
            aria-label={`${o.label}, ${o.voterIds.length} ${o.voterIds.length === 1 ? 'vote' : 'votes'}${mine ? ', your vote' : ''}`}
            className={`relative flex min-h-11 w-full items-center gap-2 overflow-hidden rounded-xl border px-3 text-left text-sm transition ${mine ? 'border-[#d9715c] bg-[#fdf0ea]' : 'border-[#e3e7dc] bg-white hover:bg-[#f7f9f2]'} disabled:cursor-default`}
          >
            <span aria-hidden="true" className={`absolute inset-y-0 left-0 transition-[width] duration-500 ${mine ? 'bg-[#f6cfc1]' : 'bg-[#e8eddf]'}`} style={{ width: `${pct}%` }} />
            <span className={`relative flex h-5 w-5 shrink-0 items-center justify-center border-2 ${poll.multiple ? 'rounded-md' : 'rounded-full'} ${mine ? 'border-[#d9715c] bg-[#d9715c] text-white' : 'border-[#b9c3ad] bg-white'}`}>{mine && <Icon name="check" className="h-3 w-3" />}</span>
            <span className={`relative min-w-0 flex-1 break-words ${leading ? 'font-semibold' : ''}`}>{o.label}</span>
            <span className="relative flex shrink-0 items-center gap-1.5">
              {o.voterIds.length > 0 && <span className="flex -space-x-1.5">{o.voterIds.slice(0, 3).map(id => <span key={id} className="rounded-full ring-2 ring-white"><Avatar person={people.get(id)} tiny /></span>)}</span>}
              <span className="text-xs font-semibold tabular-nums text-[#5c6654]">{o.voterIds.length}{totalVotes > 0 && <span className="ml-1 font-normal text-[#7a8372]">{pct}%</span>}</span>
            </span>
          </button>
        </li>
      })}
    </ul>
    <div className="mt-2 flex items-center justify-between gap-2 text-xs text-[#6c7562]" aria-live="polite">
      <span>{voters.size} {voters.size === 1 ? 'person has' : 'people have'} voted</span>
      {canClose && <button type="button" onClick={onToggleClosed} className="min-h-8 rounded-lg px-2 font-semibold text-[#a54432] hover:bg-[#f9e6df]">{poll.closed ? 'Reopen' : 'End poll'}</button>}
    </div>
  </div>
}

/** "Create a poll" dialog: a question, 2–8 options and an optional "allow multiple answers". */
export function PollModal({ close, onCreate }: { close: () => void; onCreate: (poll: { question: string; options: string[]; multiple: boolean }) => Promise<void> }) {
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [multiple, setMultiple] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const filled = options.map(o => o.trim()).filter(Boolean)
  const duplicate = new Set(filled.map(o => o.toLowerCase())).size !== filled.length
  const ready = question.trim().length > 0 && filled.length >= 2 && !duplicate

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true); setError('')
    try { await onCreate({ question: question.trim(), options: filled, multiple }); close() }
    catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }
  return <Modal title="Create a poll" close={close}>
    <form onSubmit={submit} className="space-y-4">
      <label className="block text-sm font-medium">Question<input autoFocus className={`${input} mt-2`} value={question} maxLength={200} placeholder="Where should we eat on Saturday?" onChange={e => setQuestion(e.target.value)} /></label>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">Options</legend>
        {options.map((o, i) => <div key={i} className="flex items-center gap-2">
          <input aria-label={`Option ${i + 1}`} className={input} value={o} maxLength={80} placeholder={`Option ${i + 1}`} onChange={e => setOptions(old => old.map((x, j) => (j === i ? e.target.value : x)))} />
          {options.length > 2 && <button type="button" aria-label={`Remove option ${i + 1}`} onClick={() => setOptions(old => old.filter((_, j) => j !== i))} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#6c7562] hover:bg-stone-100"><Icon name="close" className="h-4 w-4" /></button>}
        </div>)}
        {options.length < 8 && <button type="button" onClick={() => setOptions(old => [...old, ''])} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-[#a54432]"><Icon name="plus" className="h-4 w-4" />Add an option</button>}
        {duplicate && <p role="alert" className="text-xs text-[#9a3b28]">Each option needs to be different.</p>}
      </fieldset>
      <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={multiple} onChange={e => setMultiple(e.target.checked)} className="h-5 w-5 accent-[#d9715c]" />Allow people to pick more than one answer</label>
      {error && <p role="alert" className="rounded-xl bg-[#f7dfd8] p-3 text-sm text-[#7e2f20]">{error}</p>}
      <button disabled={!ready || busy} className={`${button} w-full disabled:cursor-not-allowed disabled:bg-stone-200`}>{busy ? 'Sending…' : 'Send poll'}</button>
    </form>
  </Modal>
}
