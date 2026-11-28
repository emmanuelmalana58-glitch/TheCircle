'use client'

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { messageSnippet, type ChatMessage } from '@/lib/chat-shared'
import { Icon } from '../ui'
import type { Person } from '../circle-types'
import { MentionTextarea, type MentionTextareaHandle } from './mention-textarea'
import { PollModal } from './poll'
import { Popover } from './popover'
import { nameOf } from './message-row'
import type { ChatApi } from './use-chat'
import { RecordingBar, canRecordVoice, useVoiceRecorder } from './voice'

export type ComposerHandle = { insertMention: (username: string) => void; focus: () => void; attach: (file: File) => void }

type Photo = { file: File; url: string; width?: number; height?: number }
const MAX_PHOTO = 15 * 1024 * 1024

export const Composer = forwardRef<ComposerHandle, {
  chat: ChatApi
  members: Person[]
  people: Map<string, Person>
  reply: ChatMessage | null
  typingNames: string[]
  onCancelReply: () => void
  onJump: (id: string) => void
  onSent: () => void
  notify: (message: string) => void
}>(function Composer({ chat, members, people, reply, typingNames, onCancelReply, onJump, onSent, notify }, ref) {
  const field = useRef<MentionTextareaHandle>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [busy, setBusy] = useState(false)
  const [attachRect, setAttachRect] = useState<DOMRect | null>(null)
  const [pollOpen, setPollOpen] = useState(false)
  const closePoll = useCallback(() => setPollOpen(false), [])
  const finish = useRef<(send: boolean) => void>(() => {})
  const rec = useVoiceRecorder(() => finish.current(true))
  const [voiceOk, setVoiceOk] = useState(false)
  useEffect(() => setVoiceOk(canRecordVoice()), [])

  const replyId = reply && !reply.unsent ? reply.id : undefined
  // The message being replied to was unsent while you were typing: drop the quote.
  useEffect(() => { if (reply?.unsent) onCancelReply() }, [reply?.unsent, onCancelReply])

  const clearPhoto = useCallback(() => setPhoto(old => { if (old) URL.revokeObjectURL(old.url); return null }), [])
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url) }, [photo])

  const attach = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) { notify('Only photos can be attached for now.'); return }
    if (file.size > MAX_PHOTO) { notify('Photos can be up to 15 MB.'); return }
    const url = URL.createObjectURL(file)
    setPhoto(old => { if (old) URL.revokeObjectURL(old.url); return { file, url } })
    // Reading the size up front lets the chat reserve the right amount of room before the photo loads.
    const probe = new window.Image()
    probe.onload = () => setPhoto(old => (old?.url === url ? { ...old, width: probe.naturalWidth, height: probe.naturalHeight } : old))
    probe.src = url
    field.current?.focus()
  }, [notify])

  useImperativeHandle(ref, () => ({
    insertMention: username => field.current?.insertMention(username),
    focus: () => field.current?.focus(),
    attach,
  }), [attach])

  async function send() {
    const text = draft.trim()
    if (busy) return
    if (photo) {
      setBusy(true)
      try {
        await chat.sendPhoto({ file: photo.file, caption: text, width: photo.width, height: photo.height }, replyId)
        setDraft(''); clearPhoto(); onCancelReply(); onSent()
      } catch (e) { notify((e as Error).message) } finally { setBusy(false) }
      return
    }
    if (!text) return
    setDraft(''); onCancelReply()
    void chat.sendText(text, replyId)
    onSent()
  }

  async function startVoice() {
    try { await rec.start() }
    catch (e) {
      const name = (e as Error).name
      notify(name === 'NotAllowedError' || name === 'SecurityError' ? 'Microphone access is blocked. Allow it in your browser settings to send voice messages.' : name === 'NotFoundError' ? 'No microphone was found on this device.' : 'Couldn’t start recording. Please try again.')
    }
  }
  async function finishVoice(sendIt: boolean) {
    const clip = await rec.stop(sendIt)
    if (!sendIt || !clip) return
    if (clip.durationMs < 600) { notify('Hold on a little longer to record a voice message.'); return }
    setBusy(true)
    try { await chat.sendVoice({ ...clip, durationMs: Math.min(clip.durationMs, 180000) }, replyId); onCancelReply(); onSent() }
    catch (e) { notify((e as Error).message) } finally { setBusy(false) }
  }
  useEffect(() => { finish.current = (s: boolean) => { void finishVoice(s) } })

  const hasContent = !!draft.trim() || !!photo
  const iconBtn = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#8a5a4c] hover:bg-[#f9e6df] disabled:opacity-50'

  return <div className="border-t border-[#e7ebdf] bg-white px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5">
    {typingNames.length > 0 && <p role="status" className="mb-1.5 flex items-center gap-2 px-2 text-xs text-[#677956]">
      <span aria-hidden="true" className="flex gap-0.5">{[0, 150, 300].map(d => <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#9eb186]" style={{ animationDelay: `${d}ms` }} />)}</span>
      {typingNames.length === 1 ? `${typingNames[0]} is typing…` : typingNames.length === 2 ? `${typingNames[0]} and ${typingNames[1]} are typing…` : 'Several friends are typing…'}
    </p>}

    {reply && !reply.unsent && <div className="mb-2 flex items-stretch gap-1 rounded-2xl border-l-4 border-[#d9715c] bg-[#f6f3ec] pl-3 pr-1">
      <button type="button" onClick={() => onJump(reply.id)} title="Jump to the original message" aria-label={`Replying to ${reply.authorId === chat.meId ? 'yourself' : nameOf(people, reply.authorId)}. Jump to the original message`} className="flex min-w-0 flex-1 items-center gap-2.5 py-2 text-left">
        {reply.kind === 'image' && reply.media && /* eslint-disable-next-line @next/next/no-img-element */ <img src={reply.media.url} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 text-xs font-semibold text-[#a54432]"><Icon name="reply" className="h-3.5 w-3.5" />Replying to {reply.authorId === chat.meId ? 'yourself' : nameOf(people, reply.authorId)}</span>
          <span className="block truncate text-sm text-[#5c6654]">{messageSnippet(reply)}</span>
        </span>
      </button>
      <button type="button" aria-label="Cancel reply" onClick={onCancelReply} className="flex h-11 w-11 shrink-0 items-center justify-center self-center rounded-full text-[#6c7562] hover:bg-stone-200/60"><Icon name="close" className="h-4 w-4" /></button>
    </div>}

    {photo && <div className="mb-2 flex items-center gap-3 rounded-2xl bg-[#f6f3ec] p-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={photo.url} alt="Photo ready to send" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
      <div className="min-w-0 flex-1 text-sm"><p className="truncate font-semibold">{photo.file.name}</p><p className="text-xs text-[#6c7562]">Add a caption below, then send.</p></div>
      <button type="button" aria-label="Remove photo" onClick={clearPhoto} disabled={busy} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#6c7562] hover:bg-stone-200/60"><Icon name="close" className="h-4 w-4" /></button>
    </div>}

    <div className="flex items-end gap-1.5">
      {rec.recording ? <RecordingBar elapsed={rec.elapsed} live={rec.live} busy={busy} onCancel={() => void finishVoice(false)} onSend={() => void finishVoice(true)} /> : <>
        <button type="button" aria-label="Attach a photo or create a poll" aria-haspopup="menu" aria-expanded={!!attachRect} disabled={busy} className={iconBtn} onClick={e => setAttachRect(e.currentTarget.getBoundingClientRect())}><Icon name="plus" className="h-6 w-6" /></button>
        <input ref={fileInput} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={e => { const f = e.target.files?.[0]; if (f) attach(f); e.target.value = '' }} />
        <div className="flex min-h-11 min-w-0 flex-1 items-center rounded-3xl border border-[#e3e8da] bg-[#fafbf7] px-4 py-2 focus-within:border-[#d7715e]">
          <MentionTextarea
            ref={field} label="Write a group message" value={draft} members={members}
            placeholder={photo ? 'Add a caption…' : 'Message the circle… type @ to mention'}
            onChange={v => { setDraft(v); if (v.trim()) chat.typing() }}
            onSubmit={() => void send()}
            onPaste={e => { const f = Array.from(e.clipboardData.files).find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); attach(f) } }}
          />
        </div>
        {hasContent || !voiceOk
          ? <button type="button" aria-label="Send message" onClick={() => void send()} disabled={busy || !hasContent} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#df705a] text-white transition hover:bg-[#d96049] disabled:bg-stone-200 disabled:text-stone-400"><Icon name="send" className="h-5 w-5" /></button>
          : <button type="button" aria-label="Record a voice message" title="Record a voice message" onClick={() => void startVoice()} disabled={busy} className={iconBtn}><Icon name="mic" className="h-6 w-6" /></button>}
      </>}
    </div>

    {attachRect && <Popover rect={attachRect} width={200} height={130} label="Add to message" onClose={() => setAttachRect(null)}>
      <button type="button" role="menuitem" className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm hover:bg-[#f5f7f0]" onClick={() => { setAttachRect(null); fileInput.current?.click() }}><Icon name="photo" className="text-[#6c8656]" />Photo</button>
      <button type="button" role="menuitem" className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm hover:bg-[#f5f7f0]" onClick={() => { setAttachRect(null); setPollOpen(true) }}><Icon name="poll" className="text-[#d9715c]" />Poll</button>
    </Popover>}
    {pollOpen && <PollModal close={closePoll} onCreate={async poll => { await chat.createPoll(poll, replyId); onCancelReply(); onSent() }} />}
  </div>
})
