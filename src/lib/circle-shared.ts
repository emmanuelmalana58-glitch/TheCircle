import 'server-only'
import type { ProfileRow } from './session'
import { DriveConfigError, DriveStorageError, driveHint } from './google-drive'

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Paging cursor for memory lists: "<created_at>|<id>" of the last memory already shown (the id breaks ties between same-time uploads). */
export const MEMORY_CURSOR = /^(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2}))\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
/** PostgREST filter for "strictly older than this cursor" in (created_at desc, id desc) order. The cursor must already be validated by MEMORY_CURSOR. */
export const olderThanCursor = (cursor: RegExpExecArray) => `created_at.lt."${cursor[1]}",and(created_at.eq."${cursor[1]}",id.lt.${cursor[2]})`

export const MEMORY_SORTS = ['added_desc', 'added_asc', 'taken_desc', 'taken_asc'] as const
export type MemorySort = (typeof MEMORY_SORTS)[number]
/**
 * Paging cursor for a sorted memory list. "added" sorts use "<created_at>|<id>" (the same cursor as MEMORY_CURSOR); "taken" sorts
 * (by the memory's own date) prefix the date: "<date>~<created_at>|<id>". created_at and id break ties, so no memory is skipped or repeated.
 */
export const SORTED_CURSOR = /^(?:(\d{4}-\d{2}-\d{2})~)?(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2}))\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
/** PostgREST filter for "strictly after this cursor" in the given sort order, or null if the cursor doesn't fit the sort. */
export function afterSortedCursor(sort: MemorySort, c: RegExpExecArray): string | null {
  const op = sort.endsWith('_asc') ? 'gt' : 'lt'
  if (sort.startsWith('added')) return c[1] ? null : `created_at.${op}."${c[2]}",and(created_at.eq."${c[2]}",id.${op}.${c[3]})`
  if (!c[1]) return null
  return `date.${op}.${c[1]},and(date.eq.${c[1]},created_at.${op}."${c[2]}"),and(date.eq.${c[1]},created_at.eq."${c[2]}",id.${op}.${c[3]})`
}

export const ALLOWED_MEDIA = /^(image\/(jpeg|png|gif|webp|avif|heic|heif)|video\/(mp4|webm|quicktime))$/
/** Photos sent in the group chat. */
export const ALLOWED_CHAT_IMAGE = /^image\/(jpeg|png|gif|webp|avif|heic|heif)$/
/** Voice notes recorded in the browser (Chrome/Firefox: webm/ogg, Safari: mp4). Codec suffixes are stripped before the check. */
export const ALLOWED_CHAT_AUDIO = /^audio\/(webm|ogg|mp4|mpeg|aac|x-m4a|wav)$/

/** Same-origin check for state-changing requests. */
export function sameOrigin(request: Request) {
  const origin = request.headers.get('origin')
  if (!origin) return true
  try {
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
    return new URL(origin).host === host
  } catch {
    return false
  }
}

export function mediaUrl(path: string | null | undefined) {
  return path ? `/circle-media/${path.split('/').map(encodeURIComponent).join('/')}` : undefined
}

type PersonSource = Pick<ProfileRow, 'id' | 'name' | 'username' | 'birthday' | 'avatar_path' | 'avatar_mime' | 'bio' | 'typing_at'> &
  Partial<Pick<ProfileRow, 'role' | 'last_seen_at'>>

/** Shape consumed by the Circle UI. */
export function toPerson(p: PersonSource) {
  return {
    id: p.id,
    name: p.name,
    username: p.username,
    birthday: p.birthday,
    bio: p.bio ?? undefined,
    typingAt: p.typing_at ?? undefined,
    role: p.role,
    avatar: p.avatar_path ? { id: p.avatar_path, url: mediaUrl(p.avatar_path), alt: p.name, mimeType: p.avatar_mime ?? 'image/jpeg' } : undefined,
  }
}

export function safeExtension(name: string, mime: string) {
  const fromName = name.includes('.') ? name.split('.').pop()!.toLowerCase().replace(/[^a-z0-9]/g, '') : ''
  return (fromName || mime.split('/')[1] || 'bin').slice(0, 8)
}

export function isValidDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

export const EVENT_CATEGORIES = ['Hangout', 'Birthday', 'Celebration', 'Trip', 'Reminder', 'Other'] as const
export const EVENT_STATUSES = ['pending', 'approved', 'rejected'] as const

/** 24-hour HH:MM, as sent by <input type="time">. */
export function isValidTime(value: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

/** Shape consumed by the Circle UI (and the admin dashboard). */
export function toEvent(e: Record<string, any>, author?: unknown) {
  return {
    id: e.id as string,
    title: e.title as string,
    date: e.event_date as string,
    time: e.event_time ? String(e.event_time).slice(0, 5) : undefined,
    category: e.category as string,
    notes: (e.notes as string | null) ?? undefined,
    status: e.status as (typeof EVENT_STATUSES)[number],
    authorId: e.author_id as string,
    author,
    createdAt: e.created_at as string,
  }
}

/**
 * Turns setup problems (missing env vars, Supabase not running, migration not applied,
 * wrong keys) into a message the developer can act on. Returns null for ordinary errors.
 * Safe to show: it never includes secret values.
 */
export function setupHint(error: unknown): string | null {
  if (error instanceof DriveStorageError) return error.message
  if (error instanceof DriveConfigError) return driveHint(error)
  const e = error as { message?: string; code?: string; status?: number; cause?: { code?: string } } | null
  const message = String(e?.message ?? error ?? '')
  const code = String(e?.code ?? e?.cause?.code ?? '')
  if (/Missing environment variable/i.test(message)) return `${message} Then restart "npm run dev".`
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|network|Failed to fetch/i.test(message + code))
    return 'Can’t reach Supabase. Is it running (npm run db:start) and does NEXT_PUBLIC_SUPABASE_URL in .env.local match?'
  if (/invalid api key|invalid jwt|JWT|apikey/i.test(message) || e?.status === 401)
    return 'Supabase rejected the keys. Check NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY in .env.local, then restart "npm run dev".'
  if (code === '42703' || /column .* does not exist|Could not find the '.*' column/i.test(message))
    return 'The group chat needs a database update. Apply supabase/migrations/20260105000000_group_chat.sql (npm run db:reset locally, or run the file in the Supabase SQL Editor).'
  if (code === '42P01' || code === 'PGRST205' || /schema cache|does not exist|relation .* does not exist/i.test(message))
    return 'Some database tables are missing. Apply every file in supabase/migrations (npm run db:reset locally, or run them in order in the Supabase SQL Editor). Albums need 20260102000000_albums.sql and calendar events need 20260104000000_events.sql.'
  return null
}
