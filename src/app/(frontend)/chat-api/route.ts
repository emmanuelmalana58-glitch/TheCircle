import { adminClient } from '@/lib/supabase/admin'
import { removeMedia, storeMedia } from '@/lib/media-storage'
import { getMember } from '@/lib/session'
import { ALLOWED_CHAT_AUDIO, ALLOWED_CHAT_IMAGE, UUID, mediaUrl, safeExtension, sameOrigin, setupHint } from '@/lib/circle-shared'
import { checkDriveUpload } from '@/lib/direct-upload'
import {
  MAX_TEXT, MAX_VOICE_MS, WAVEFORM_BARS, isSingleEmoji, parseMentions,
  type ChatMessage, type ChatPayload, type ChatPoll, type ChatReplyPreview,
} from '@/lib/chat-shared'

/**
 * Group chat API. Same security model as circle-api: every request is authorised through getMember(),
 * state-changing requests are same-origin only, and the browser never talks to Supabase directly.
 *
 * GET  /chat-api                    latest messages + reactions + polls + pinned + who is online / typing
 * GET  /chat-api?before=<ISO date>  one older page of messages (for "load earlier")
 * POST /chat-api  action = send | create_poll | edit | unsend | react | pin | vote | close_poll | typing
 *
 * The UI polls the GET every couple of seconds while the chat is open, so everything below (messages, edits,
 * unsent states, replies, mentions, media, polls, votes, reactions, pins, typing) reaches every member quickly.
 */

type Row = Record<string, any>
type Db = ReturnType<typeof adminClient>
const fail = (error: string, status = 400) => Response.json({ error }, { status })

const PAGE = 60
const MAX_IMAGE_BYTES = 15 * 1024 * 1024
const MAX_VOICE_BYTES = 4 * 1024 * 1024 // 3 min of voice is ~3 MB; Vercel functions reject request bodies over ~4.5 MB
const MAX_PINS = 20
const MAX_MY_EMOJIS_PER_MESSAGE = 8
const MESSAGE_COLUMNS = '*'

/** Turns raw rows into the shape the UI consumes (reactions, poll results, reply quote, media URLs). */
async function serialize(db: Db, rows: Row[]): Promise<ChatMessage[]> {
  if (!rows.length) return []
  const ids = rows.map(r => r.id as string)
  const known = new Map(rows.map(r => [r.id as string, r]))
  const replyIds = [...new Set(rows.map(r => r.reply_to as string | null).filter((id): id is string => !!id))]
  const missingReplyIds = replyIds.filter(id => !known.has(id))
  const pollMessageIds = rows.filter(r => r.kind === 'poll' && !r.unsent_at).map(r => r.id as string)

  const [reactions, polls, replies] = await Promise.all([
    db.from('reactions').select('message_id,emoji,author_id,created_at').in('message_id', ids).order('created_at').limit(10000),
    pollMessageIds.length ? db.from('polls').select('id,message_id,question,multiple,closed_at').in('message_id', pollMessageIds) : Promise.resolve({ data: [] as Row[], error: null }),
    missingReplyIds.length ? db.from('messages').select('id,kind,text,author_id,unsent_at,media_path').in('id', missingReplyIds) : Promise.resolve({ data: [] as Row[], error: null }),
  ])
  if (reactions.error) throw reactions.error
  if (polls.error) throw polls.error
  if (replies.error) throw replies.error

  const pollRows = (polls.data as Row[]) ?? []
  const pollIds = pollRows.map(p => p.id as string)
  const [options, votes] = pollIds.length
    ? await Promise.all([
        db.from('poll_options').select('id,poll_id,label,position').in('poll_id', pollIds).order('position'),
        db.from('poll_votes').select('option_id,poll_id,user_id').in('poll_id', pollIds),
      ])
    : [{ data: [] as Row[], error: null }, { data: [] as Row[], error: null }]
  if (options.error) throw options.error
  if (votes.error) throw votes.error

  const reactionsByMessage = new Map<string, Map<string, string[]>>()
  for (const r of (reactions.data as Row[]) ?? []) {
    const byEmoji = reactionsByMessage.get(r.message_id) ?? new Map<string, string[]>()
    byEmoji.set(r.emoji, [...(byEmoji.get(r.emoji) ?? []), r.author_id])
    reactionsByMessage.set(r.message_id, byEmoji)
  }
  const voterIds = new Map<string, string[]>()
  for (const v of (votes.data as Row[]) ?? []) voterIds.set(v.option_id, [...(voterIds.get(v.option_id) ?? []), v.user_id])
  const pollByMessage = new Map<string, ChatPoll>()
  for (const p of pollRows) {
    pollByMessage.set(p.message_id, {
      id: p.id, question: p.question, multiple: !!p.multiple, closed: !!p.closed_at,
      options: ((options.data as Row[]) ?? []).filter(o => o.poll_id === p.id).map(o => ({ id: o.id, label: o.label, voterIds: voterIds.get(o.id) ?? [] })),
    })
  }
  for (const r of (replies.data as Row[]) ?? []) known.set(r.id, r)

  const preview = (id: string): ChatReplyPreview | undefined => {
    const r = known.get(id)
    if (!r) return undefined
    const unsent = !!r.unsent_at
    return {
      id: r.id, kind: r.kind ?? 'text', text: unsent ? '' : String(r.text ?? '').slice(0, 140), authorId: r.author_id, unsent,
      imageUrl: !unsent && r.kind === 'image' ? mediaUrl(r.media_path) : undefined,
    }
  }

  return rows.map(r => {
    const unsent = !!r.unsent_at
    return {
      id: r.id,
      clientId: r.client_id ?? undefined,
      kind: r.kind ?? 'text',
      text: unsent ? '' : r.text ?? '',
      createdAt: r.created_at,
      editedAt: !unsent && r.edited_at ? r.edited_at : undefined,
      unsent,
      authorId: r.author_id,
      replyTo: r.reply_to ? preview(r.reply_to) : undefined,
      mentions: unsent ? [] : (r.mentions ?? []),
      everyone: unsent ? false : !!r.mention_everyone,
      pinnedAt: !unsent && r.pinned_at ? r.pinned_at : undefined,
      media: !unsent && r.media_path && r.kind !== 'text' ? {
        url: mediaUrl(r.media_path)!, mimeType: r.media_mime ?? '', durationMs: r.media_duration_ms ?? undefined,
        waveform: r.waveform ?? undefined, width: r.media_width ?? undefined, height: r.media_height ?? undefined,
      } : undefined,
      poll: !unsent ? pollByMessage.get(r.id) : undefined,
      reactions: unsent ? [] : [...(reactionsByMessage.get(r.id) ?? new Map<string, string[]>()).entries()].map(([emoji, userIds]) => ({ emoji, userIds })),
    } satisfies ChatMessage
  })
}

export async function GET(request: Request) {
  try {
    const me = await getMember()
    if (!me) return fail('Sign in with an approved account to continue.', 401)
    const db = adminClient()
    const url = new URL(request.url)
    const beforeParam = url.searchParams.get('before')
    if (beforeParam && !Number.isFinite(Date.parse(beforeParam))) return fail('Invalid page.')

    let query = db.from('messages').select(MESSAGE_COLUMNS).order('created_at', { ascending: false }).limit(PAGE + 1)
    if (beforeParam) query = query.lt('created_at', beforeParam)
    const { data, error } = await query
    if (error) throw error
    const all = data as Row[]
    const hasMore = all.length > PAGE
    const rows = all.slice(0, PAGE).reverse()

    const messages = await serialize(db, rows)
    const payload: ChatPayload & { pinned?: ChatMessage[] } = { messages, presence: [], hasMore, serverTime: new Date().toISOString() }
    if (beforeParam) return Response.json(payload)

    // Pinned items can be older than the page we just loaded, so they travel separately.
    const [pinned, presence] = await Promise.all([
      db.from('messages').select(MESSAGE_COLUMNS).not('pinned_at', 'is', null).is('unsent_at', null).order('pinned_at', { ascending: false }).limit(MAX_PINS),
      db.from('profiles').select('id,typing_at,last_seen_at').eq('status', 'approved').limit(200),
    ])
    if (pinned.error) throw pinned.error
    if (presence.error) throw presence.error
    payload.pinned = await serialize(db, pinned.data as Row[])
    payload.presence = (presence.data as Row[]).map(p => ({ id: p.id, lastSeenAt: p.last_seen_at ?? undefined, typingAt: p.typing_at ?? undefined }))

    // Presence heartbeat: opening / polling the chat marks you as active (at most every 25 s).
    if (!me.last_seen_at || Date.now() - Date.parse(me.last_seen_at) > 25_000) {
      await db.from('profiles').update({ last_seen_at: new Date().toISOString() }).eq('id', me.id)
    }
    return Response.json(payload)
  } catch (error) {
    console.error('[chat-api]', error)
    return fail(setupHint(error) ?? 'Could not load the group chat.', 500)
  }
}

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail('Invalid request origin.', 403)
    const me = await getMember()
    if (!me) return fail('Sign in with an approved account to continue.', 401)

    const db = adminClient()
    const form = await request.formData()
    const action = String(form.get('action') || '')
    const text = (key: string, max = 1000) => String(form.get(key) || '').trim().slice(0, max)

    const members = async () => {
      const { data, error } = await db.from('profiles').select('id,username').eq('status', 'approved').limit(200)
      if (error) throw error
      return data as { id: string; username: string }[]
    }
    const loadMessage = async (id: string) => {
      if (!UUID.test(id)) return { error: fail('Invalid message.') }
      const { data, error } = await db.from('messages').select('*').eq('id', id).maybeSingle()
      if (error) throw error
      if (!data) return { error: fail('That message no longer exists.', 404) }
      return { row: data as Row }
    }
    const respondWith = async (id: string) => {
      const { data, error } = await db.from('messages').select('*').eq('id', id).maybeSingle()
      if (error) throw error
      const [message] = await serialize(db, data ? [data as Row] : [])
      return Response.json({ ok: true, message })
    }
    /** Validates the optional reply target shared by send and create_poll. */
    const replyTarget = async () => {
      const replyTo = text('replyTo', 40)
      if (!replyTo) return { id: null as string | null }
      const target = await loadMessage(replyTo)
      if (target.error) return { error: target.error }
      if (target.row!.unsent_at) return { error: fail('That message was unsent, so it can’t be replied to.') }
      return { id: replyTo as string | null }
    }
    const clientId = (() => { const v = text('clientId', 40); return UUID.test(v) ? v : null })()
    /** If this send was already stored (a retry), hand back the existing message instead of creating a duplicate. */
    const existingByClientId = async () => {
      if (!clientId) return null
      const { data } = await db.from('messages').select('id').eq('author_id', me.id).eq('client_id', clientId).maybeSingle()
      return data ? (data as Row).id as string : null
    }

    if (action === 'send') {
      const prior = await existingByClientId()
      if (prior) return respondWith(prior)

      const body = text('text', MAX_TEXT)
      const file = form.get('file')
      const reply = await replyTarget()
      if (reply.error) return reply.error
      const insert: Row = { author_id: me.id, text: body, reply_to: reply.id, client_id: clientId, kind: 'text' }
      let uploaded: string | null = null

      const mediaPath = text('mediaPath', 300)
      const dim = (key: string) => { const n = Math.round(Number(text(key, 6))); return Number.isFinite(n) && n > 0 && n <= 20000 ? n : null }

      if (mediaPath && !(file instanceof File && file.size)) {
        // Big photo: the browser already uploaded it to Google Drive in chunks via /upload-api (Vercel functions
        // can't receive request bodies over ~4.5 MB); verify it and attach it to the message.
        const checked = await checkDriveUpload(me.id, mediaPath, 'chat', ALLOWED_CHAT_IMAGE)
        if (checked.error !== undefined) return fail(checked.error)
        Object.assign(insert, { kind: 'image', media_mime: checked.mime, media_width: dim('width'), media_height: dim('height') })
        uploaded = mediaPath
        insert.media_path = mediaPath
      } else if (file instanceof File && file.size) {
        const mime = file.type.split(';')[0].trim().toLowerCase()
        const wantsVoice = text('kind', 10) === 'voice'
        if (wantsVoice) {
          if (!ALLOWED_CHAT_AUDIO.test(mime) || file.size > MAX_VOICE_BYTES) return fail('That voice message couldn’t be sent. Try recording it again.')
          const duration = Math.round(Number(text('durationMs', 10)))
          if (!Number.isFinite(duration) || duration < 300 || duration > MAX_VOICE_MS + 3000) return fail('Voice messages can be up to 3 minutes long.')
          let waveform: number[] = []
          try {
            const raw = JSON.parse(text('waveform', 600) || '[]')
            if (Array.isArray(raw)) waveform = raw.slice(0, WAVEFORM_BARS).map(n => Math.max(0, Math.min(100, Math.round(Number(n) || 0))))
          } catch { /* a missing waveform just draws flat bars */ }
          Object.assign(insert, { kind: 'voice', text: '', media_mime: mime, media_duration_ms: duration, waveform })
        } else {
          if (!ALLOWED_CHAT_IMAGE.test(mime) || file.size > MAX_IMAGE_BYTES) return fail('Choose a photo (JPG, PNG, WebP, GIF or HEIC) smaller than 15 MB.')
          Object.assign(insert, { kind: 'image', media_mime: mime, media_width: dim('width'), media_height: dim('height') })
        }
        const path = await storeMedia({ data: Buffer.from(await file.arrayBuffer()), mimeType: mime, ext: safeExtension(file.name, mime), owner: me.id, kind: 'chat' })
        uploaded = path
        insert.media_path = path
      } else if (!body) return fail('Write a message first.')

      const { mentions, everyone } = parseMentions(body, await members())
      Object.assign(insert, { mentions: mentions.filter(id => id !== me.id), mention_everyone: everyone })

      const { data, error } = await db.from('messages').insert(insert).select('id').single()
      if (error) {
        if (uploaded) await removeMedia([uploaded])
        if (error.code === '23505') { const again = await existingByClientId(); if (again) return respondWith(again) }
        throw error
      }
      return respondWith((data as Row).id)
    }

    if (action === 'create_poll') {
      const prior = await existingByClientId()
      if (prior) return respondWith(prior)
      const question = text('question', 200)
      if (!question) return fail('Ask a question for your poll.')
      const labels = form.getAll('option').map(v => String(v).trim().slice(0, 80)).filter(Boolean)
      if (new Set(labels.map(l => l.toLowerCase())).size !== labels.length) return fail('Each poll option needs to be different.')
      if (labels.length < 2) return fail('Add at least two options.')
      if (labels.length > 8) return fail('A poll can have up to 8 options.')
      const reply = await replyTarget()
      if (reply.error) return reply.error

      const { data: message, error } = await db.from('messages').insert({ author_id: me.id, kind: 'poll', text: question, reply_to: reply.id, client_id: clientId }).select('id').single()
      if (error) {
        if (error.code === '23505') { const again = await existingByClientId(); if (again) return respondWith(again) }
        throw error
      }
      const messageId = (message as Row).id as string
      const poll = await db.from('polls').insert({ message_id: messageId, question, multiple: text('multiple', 1) === '1' }).select('id').single()
      const opts = poll.error ? null : await db.from('poll_options').insert(labels.map((label, position) => ({ poll_id: (poll.data as Row).id, label, position })))
      if (poll.error || opts?.error) {
        await db.from('messages').delete().eq('id', messageId) // cascades to the poll and options
        throw poll.error ?? opts?.error
      }
      return respondWith(messageId)
    }

    if (action === 'edit') {
      const found = await loadMessage(text('message', 40))
      if (found.error) return found.error
      const row = found.row!
      if (row.author_id !== me.id) return fail('You can only edit your own messages.', 403)
      if (row.unsent_at) return fail('That message was unsent.')
      if (row.kind !== 'text' && row.kind !== 'image') return fail('Only text messages and photo captions can be edited.')
      const body = text('text', MAX_TEXT)
      if (row.kind === 'text' && !body) return fail('A message can’t be empty. Unsend it instead.')
      if (body === row.text) return respondWith(row.id)
      const { mentions, everyone } = parseMentions(body, await members())
      const { error } = await db.from('messages').update({
        text: body, edited_at: new Date().toISOString(), mentions: mentions.filter(id => id !== me.id), mention_everyone: everyone,
      }).eq('id', row.id).eq('author_id', me.id).is('unsent_at', null)
      if (error) throw error
      return respondWith(row.id)
    }

    if (action === 'unsend') {
      const found = await loadMessage(text('message', 40))
      if (found.error) return found.error
      const row = found.row!
      if (row.author_id !== me.id) return fail('You can only unsend your own messages.', 403)
      if (!row.unsent_at) {
        // Wipe the content but keep the row, so replies still point at a "Message unsent" placeholder.
        const { error } = await db.from('messages').update({
          text: '', unsent_at: new Date().toISOString(), edited_at: null, mentions: [], mention_everyone: false, pinned_at: null, pinned_by: null,
          media_path: null, media_mime: null, media_duration_ms: null, media_width: null, media_height: null, waveform: null,
        }).eq('id', row.id).eq('author_id', me.id)
        if (error) throw error
        await db.from('reactions').delete().eq('message_id', row.id)
        await db.from('polls').delete().eq('message_id', row.id) // cascades to options and votes
        if (row.media_path) {
          const cleanup = await removeMedia([row.media_path as string])
          if (cleanup.failed) console.error('[chat-api] unsent, but the file could not be removed from storage:', row.media_path)
        }
      }
      return respondWith(row.id)
    }

    if (action === 'react') {
      const found = await loadMessage(text('message', 40))
      if (found.error) return found.error
      if (found.row!.unsent_at) return fail('That message was unsent.')
      const emoji = text('emoji', 16)
      if (!isSingleEmoji(emoji)) return fail('Pick a single emoji.')
      const { data: mine, error: mineError } = await db.from('reactions').select('id,emoji').eq('author_id', me.id).eq('message_id', found.row!.id)
      if (mineError) throw mineError
      const existing = (mine as Row[]).find(r => r.emoji === emoji)
      if (existing) {
        const { error } = await db.from('reactions').delete().eq('id', existing.id)
        if (error) throw error
      } else {
        if ((mine as Row[]).length >= MAX_MY_EMOJIS_PER_MESSAGE) return fail(`You can add up to ${MAX_MY_EMOJIS_PER_MESSAGE} different reactions to one message.`)
        const { error } = await db.from('reactions').insert({ author_id: me.id, message_id: found.row!.id, emoji, kind: 'emoji' })
        if (error && error.code !== '23505') throw error // 23505: a double-tap raced itself, already stored
      }
      return respondWith(found.row!.id)
    }

    if (action === 'pin') {
      const found = await loadMessage(text('message', 40))
      if (found.error) return found.error
      const row = found.row!
      if (row.unsent_at) return fail('That message was unsent.')
      const pin = text('pinned', 1) !== '0'
      if (pin && !row.pinned_at) {
        const { count, error: countError } = await db.from('messages').select('id', { count: 'exact', head: true }).not('pinned_at', 'is', null)
        if (countError) throw countError
        if ((count ?? 0) >= MAX_PINS) return fail(`You can pin up to ${MAX_PINS} items. Unpin one first.`)
      }
      const { error } = await db.from('messages').update(pin ? { pinned_at: row.pinned_at ?? new Date().toISOString(), pinned_by: row.pinned_at ? row.pinned_by : me.id } : { pinned_at: null, pinned_by: null }).eq('id', row.id)
      if (error) throw error
      return respondWith(row.id)
    }

    if (action === 'vote') {
      const optionId = text('option', 40)
      if (!UUID.test(optionId)) return fail('Invalid option.')
      const { data: option, error: optionError } = await db.from('poll_options').select('id,poll_id').eq('id', optionId).maybeSingle()
      if (optionError) throw optionError
      if (!option) return fail('That option no longer exists.', 404)
      const { data: poll, error: pollError } = await db.from('polls').select('id,message_id,multiple,closed_at').eq('id', (option as Row).poll_id).maybeSingle()
      if (pollError) throw pollError
      if (!poll) return fail('That poll no longer exists.', 404)
      if ((poll as Row).closed_at) return fail('This poll has ended.')
      const { data: mine, error: mineError } = await db.from('poll_votes').select('option_id').eq('poll_id', (poll as Row).id).eq('user_id', me.id)
      if (mineError) throw mineError
      const already = (mine as Row[]).some(v => v.option_id === optionId)
      if (already) {
        const { error } = await db.from('poll_votes').delete().eq('option_id', optionId).eq('user_id', me.id)
        if (error) throw error
      } else {
        if (!(poll as Row).multiple && (mine as Row[]).length) {
          const { error } = await db.from('poll_votes').delete().eq('poll_id', (poll as Row).id).eq('user_id', me.id)
          if (error) throw error
        }
        const { error } = await db.from('poll_votes').insert({ option_id: optionId, poll_id: (poll as Row).id, user_id: me.id })
        if (error && error.code !== '23505') throw error
      }
      return respondWith((poll as Row).message_id)
    }

    if (action === 'close_poll') {
      const found = await loadMessage(text('message', 40))
      if (found.error) return found.error
      const row = found.row!
      if (row.kind !== 'poll' || row.unsent_at) return fail('That isn’t an open poll.')
      if (row.author_id !== me.id && me.role !== 'admin') return fail('Only the person who made the poll can end it.', 403)
      const closed = text('closed', 1) !== '0'
      const { error } = await db.from('polls').update({ closed_at: closed ? new Date().toISOString() : null }).eq('message_id', row.id)
      if (error) throw error
      return respondWith(row.id)
    }

    if (action === 'typing') {
      await db.from('profiles').update({ typing_at: new Date().toISOString() }).eq('id', me.id)
      return Response.json({ ok: true })
    }

    return fail('Unknown action.')
  } catch (error) {
    console.error('[chat-api]', error)
    return fail(setupHint(error) ?? 'Something went wrong. Please try again.', 500)
  }
}
