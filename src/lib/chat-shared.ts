// Shared by the browser (circle UI) and the server (chat-api). Keep this file free of server-only imports.

export type ChatKind = 'text' | 'image' | 'voice' | 'poll'

export type ChatMedia = { url: string; mimeType: string; durationMs?: number; waveform?: number[]; width?: number; height?: number }
export type ChatPollOption = { id: string; label: string; voterIds: string[] }
export type ChatPoll = { id: string; question: string; multiple: boolean; closed: boolean; options: ChatPollOption[] }
export type ChatReaction = { emoji: string; userIds: string[] }
export type ChatReplyPreview = { id: string; kind: ChatKind; text: string; authorId?: string; unsent: boolean; imageUrl?: string }
export type ChatMessage = {
  id: string
  clientId?: string
  kind: ChatKind
  text: string
  createdAt: string
  editedAt?: string
  unsent: boolean
  authorId: string
  replyTo?: ChatReplyPreview
  mentions: string[]
  everyone: boolean
  pinnedAt?: string
  media?: ChatMedia
  poll?: ChatPoll
  reactions: ChatReaction[]
  /** Client only: a message that is still being sent (or failed to send). */
  pending?: 'sending' | 'failed'
}
export type ChatPresence = { id: string; lastSeenAt?: string; typingAt?: string }
export type ChatPayload = { messages: ChatMessage[]; presence: ChatPresence[]; hasMore: boolean; serverTime: string }

export const MAX_TEXT = 2000
export const MAX_VOICE_MS = 3 * 60 * 1000
export const WAVEFORM_BARS = 40
export const ACTIVE_WINDOW_MS = 2 * 60 * 1000
export const TYPING_WINDOW_MS = 8000

/** The emojis shown in the quick-reaction bar; the "+" picker offers more. */
export const QUICK_EMOJIS = ['❤️', '😂', '👍', '😮', '😢', '🙏'] as const
export const MORE_EMOJIS = [
  '😀', '😁', '🥹', '😍', '🥰', '😘', '😎', '🤩', '🤗', '🤔', '😅', '🙃',
  '😭', '😡', '🥳', '😴', '🤯', '😬', '🙌', '👏', '💪', '🔥', '✨', '🎉',
  '👀', '💯', '💔', '🫶', '🤝', '👎', '☕', '🍕', '🎂', '🌸', '🌈', '☀️',
] as const

/** A single emoji (one grapheme containing a pictographic symbol). */
export function isSingleEmoji(value: string) {
  if (!value || value.length > 16) return false
  const segments = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)] : [value]
  return segments.length === 1 && /\p{Extended_Pictographic}/u.test(value)
}

type Mentionable = { id: string | number; username: string; name?: string }

/** `@name` tokens: `@` must start the text or follow whitespace/punctuation (so emails are ignored). */
const MENTION = /(^|[\s(\[{"'])@([A-Za-z0-9_.-]{1,40})/g

/**
 * Finds @mentions in a message. A token matches a member username (case-insensitive); trailing
 * punctuation such as "@sam." or "@sam," is ignored. `@everyone` (and `@all`) mention the whole circle.
 * The server calls this too, so a client can never claim to have mentioned someone the text doesn't name.
 */
export function parseMentions(text: string, members: Mentionable[]) {
  const byUsername = new Map(members.map(m => [m.username.toLowerCase(), String(m.id)]))
  const ids = new Set<string>()
  let everyone = false
  for (const match of text.matchAll(MENTION)) {
    let token = match[2].toLowerCase()
    while (token) {
      if (token === 'everyone' || token === 'all') { everyone = true; break }
      const id = byUsername.get(token)
      if (id) { ids.add(id); break }
      const trimmed = token.replace(/[.\-_]+$/, '')
      if (trimmed === token) break
      token = trimmed
    }
  }
  return { mentions: [...ids], everyone }
}

export type TextPart = { type: 'text'; value: string } | { type: 'mention'; value: string; userId?: string; everyone?: boolean } | { type: 'link'; value: string }

/** Splits text into plain, @mention and link parts for rendering. */
export function splitMessageText(text: string, members: Mentionable[]): TextPart[] {
  const byUsername = new Map(members.map(m => [m.username.toLowerCase(), String(m.id)]))
  const parts: TextPart[] = []
  const pattern = /(^|[\s(\[{"'])@([A-Za-z0-9_.-]{1,40})|(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g
  let last = 0
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0
    if (match[3]) {
      if (start > last) parts.push({ type: 'text', value: text.slice(last, start) })
      parts.push({ type: 'link', value: match[3] })
      last = start + match[3].length
      continue
    }
    let token = match[2]
    let found: TextPart | null = null
    while (token) {
      const lower = token.toLowerCase()
      if (lower === 'everyone' || lower === 'all') { found = { type: 'mention', value: `@${token}`, everyone: true }; break }
      const id = byUsername.get(lower)
      if (id) { found = { type: 'mention', value: `@${token}`, userId: id }; break }
      const trimmed = token.replace(/[.\-_]+$/, '')
      if (trimmed === token) break
      token = trimmed
    }
    if (!found) continue
    const mentionStart = start + match[1].length
    if (mentionStart > last) parts.push({ type: 'text', value: text.slice(last, mentionStart) })
    parts.push(found)
    last = mentionStart + found.value.length
  }
  if (last < text.length) parts.push({ type: 'text', value: text.slice(last) })
  return parts
}

/** Short one-line description of a message, used in reply quotes, pinned lists and toasts. */
export function messageSnippet(m: Pick<ChatMessage | ChatReplyPreview, 'kind' | 'text' | 'unsent'> & { poll?: ChatPoll }) {
  if (m.unsent) return 'Message unsent'
  if (m.kind === 'image') return m.text ? `📷 ${m.text}` : '📷 Photo'
  if (m.kind === 'voice') return '🎤 Voice message'
  if (m.kind === 'poll') return `📊 ${m.poll?.question ?? (m.text || 'Poll')}`
  return m.text
}

export function formatDuration(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
