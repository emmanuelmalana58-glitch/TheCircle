import { createClient } from '@supabase/supabase-js'
import { adminClient } from '@/lib/supabase/admin'
import { supabaseAnonKey, supabaseUrl } from '@/lib/supabase/env'
import { removeMedia, storeMedia } from '@/lib/media-storage'
import { getMember, PROFILE_PUBLIC_COLUMNS, type ProfileRow } from '@/lib/session'
import type { MemorySort } from '@/lib/circle-shared'
import { ALLOWED_CHAT_IMAGE, ALLOWED_MEDIA, EVENT_CATEGORIES, MEMORY_SORTS, SORTED_CURSOR, UUID, isValidDate, isValidTime, afterSortedCursor, mediaUrl, safeExtension, sameOrigin, setupHint, toEvent, toPerson } from '@/lib/circle-shared'
import { checkDriveUpload } from '@/lib/direct-upload'

/** Memories have no size limit (Drive's own 5 TB applies); this only bounds the non-chunked path, which buffers the file in memory. */
const INLINE_UPLOAD_MAX_BYTES = 25 * 1024 * 1024

type Row = Record<string, any>
const fail = (error: string, status = 400) => Response.json({ error }, { status })
const USERNAME = /^[A-Za-z0-9_.-]{2,40}$/

/**
 * Memories are served in pages, newest first, so the feed can grow without any limit: the browser asks for older pages as you
 * scroll. Nothing here ever deletes or hides older memories, and nothing is dropped when new ones are uploaded.
 */
const MEMORY_PAGE = 48
/** PostgREST (Supabase's API) returns at most 1000 rows per request by default. */
const ROW_CHUNK = 1000

/** Reads a whole query in chunks of ROW_CHUNK rows so nothing is silently cut off at the server's row limit. */
async function selectAll(build: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>) {
  const rows: Row[] = []
  for (let from = 0; ; from += ROW_CHUNK) {
    const { data, error } = await build(from, from + ROW_CHUNK - 1)
    if (error) return { data: null, error }
    rows.push(...(data ?? []))
    if ((data?.length ?? 0) < ROW_CHUNK) return { data: rows, error: null }
  }
}

const loadFailed = (error: unknown) => {
  console.error('[circle-api]', error)
  return fail(setupHint(error) ?? 'Could not load your circle.', 500)
}

/**
 * GET /circle-api?memories=1[&before=<cursor>][&sort=added_desc|added_asc|taken_desc|taken_asc][&type=photo|video][&q=<text>][&album=<id>][&author=<memberId>][&ids=<id,id>]
 *   One page of memories (newest added first unless `sort` says otherwise): { memories, hasMore, nextCursor, total? }. `total` is only sent with the first page.
 * GET /circle-api?uploaders=1
 *   How many memories each member has shared: { uploaders: [{ id, count }] } (members with none are left out). Used by the "By Uploader" tab.
 * GET /circle-api?albumIds=<albumId>
 *   Just the ids of every memory in an album: { ids }.
 */
async function memoriesPage(params: URLSearchParams) {
  const db = adminClient()

  if (params.has('albumIds')) {
    const albumId = params.get('albumIds') ?? ''
    if (!UUID.test(albumId)) return fail('Invalid album.')
    const links = await selectAll((from, to) => db.from('album_memories').select('memory_id').eq('album_id', albumId).order('memory_id').range(from, to))
    if (links.error) return loadFailed(links.error)
    return Response.json({ ids: links.data!.map(r => r.memory_id as string) })
  }

  if (params.has('uploaders')) {
    // One cheap head-count per approved member (a private circle is small), so no memory rows are loaded just to be counted.
    const members = await db.from('profiles').select('id').eq('status', 'approved').limit(200)
    if (members.error) return loadFailed(members.error)
    const counts = await Promise.all((members.data as Row[]).map(async m => {
      const { count, error } = await db.from('memories').select('id', { count: 'exact', head: true }).eq('author_id', m.id as string)
      return { id: m.id as string, count: error ? 0 : count ?? 0 }
    }))
    return Response.json({ uploaders: counts.filter(c => c.count > 0).sort((a, b) => b.count - a.count) })
  }

  const album = params.get('album') ?? ''
  if (album && !UUID.test(album)) return fail('Invalid album.')
  const author = params.get('author') ?? ''
  if (author && !UUID.test(author)) return fail('Invalid member.')
  const type = params.get('type')
  const q = (params.get('q') ?? '').trim().slice(0, 100)
  const before = params.get('before')
  const sortParam = params.get('sort') ?? 'added_desc'
  if (!(MEMORY_SORTS as readonly string[]).includes(sortParam)) return fail('Invalid sort.')
  const sort = sortParam as MemorySort
  const asc = sort.endsWith('_asc')
  const cursor = before ? SORTED_CURSOR.exec(before) : null
  const cursorFilter = cursor ? afterSortedCursor(sort, cursor) : null
  if (before && !cursorFilter) return fail('Invalid page.')
  const ids = params.get('ids')?.split(',').filter(Boolean) ?? null
  if (ids && (ids.length > MEMORY_PAGE || ids.some(id => !UUID.test(id)))) return fail('Invalid selection.')

  let query: any = db.from('memories')
    .select(album ? '*, album_memories!inner(album_id)' : '*', before || ids ? {} : { count: 'exact' })
  if (sort.startsWith('taken')) query = query.order('date', { ascending: asc })
  query = query.order('created_at', { ascending: asc }).order('id', { ascending: asc })
  if (ids) query = query.in('id', ids)
  else query = query.limit(MEMORY_PAGE + 1) // one extra row tells us whether there is another page
  if (album) query = query.eq('album_memories.album_id', album)
  if (author) query = query.eq('author_id', author)
  if (type === 'video') query = query.like('file_mime', 'video/%')
  else if (type === 'photo') query = query.not('file_mime', 'like', 'video/%')
  if (q) query = query.ilike('description', `%${q.replace(/[\\%_]/g, '\\$&')}%`)
  if (cursorFilter) query = query.or(cursorFilter)

  const [found, profiles] = await Promise.all([
    query,
    db.from('profiles').select(PROFILE_PUBLIC_COLUMNS).eq('status', 'approved').order('created_at').limit(200),
  ])
  if (found.error || profiles.error) return loadFailed(found.error ?? profiles.error)

  const rows = (found.data ?? []) as Row[]
  const shown = ids ? rows : rows.slice(0, MEMORY_PAGE)
  const last = shown[shown.length - 1]

  // Heart counts for just this page (one small query), instead of loading every reaction ever made.
  const hearts = new Map<string, number>()
  if (shown.length) {
    const reactions = await db.from('reactions').select('memory_id').in('memory_id', shown.map(m => m.id as string))
    if (reactions.error) return loadFailed(reactions.error)
    ;(reactions.data as Row[]).forEach(r => hearts.set(r.memory_id, (hearts.get(r.memory_id) ?? 0) + 1))
  }

  const people = new Map((profiles.data as ProfileRow[]).map(p => [p.id, toPerson(p)]))
  return Response.json({
    memories: shown.map(m => toMemory(m, people, hearts)),
    hasMore: !ids && rows.length > MEMORY_PAGE,
    nextCursor: last ? `${sort.startsWith('taken') ? `${last.date}~` : ''}${last.created_at}|${last.id}` : null,
    ...(before || ids ? {} : { total: found.count ?? shown.length }),
  })
}

const toMemory = (m: Row, people: Map<string, ReturnType<typeof toPerson>>, hearts: Map<string, number>) => ({
  id: m.id,
  description: m.description ?? '',
  date: m.date,
  createdAt: m.created_at as string,
  author: people.get(m.author_id),
  reactions: hearts.get(m.id) ?? 0,
  file: { id: m.id, url: mediaUrl(m.file_path), alt: m.file_alt ?? m.description ?? undefined, mimeType: m.file_mime },
})

export async function GET(request: Request) {
  const me = await getMember()
  const params = new URL(request.url).searchParams
  const wantsMemories = params.has('memories') || params.has('albumIds') || params.has('uploaders')
  if (!me) {
    return Response.json(wantsMemories
      ? { memories: [], ids: [], uploaders: [], hasMore: false, nextCursor: null, total: 0 }
      : { user: null, members: [], albums: [], albumsReady: false, events: [], eventsReady: false })
  }
  if (wantsMemories) return memoriesPage(params)

  const db = adminClient()
  // Everyone sees approved events. You also see your own pending/declined submissions; the admin also sees every pending one.
  const eventFilter = me.role === 'admin' ? `status.in.(approved,pending),author_id.eq.${me.id}` : `status.eq.approved,author_id.eq.${me.id}`
  // This is the small "shell" the page re-fetches every few seconds. Memories are NOT in it (see memoriesPage), so it stays
  // the same size no matter how many photos the circle has. Albums come with a count and a cover instead of every memory id.
  const [profiles, albums, events] = await Promise.all([
    db.from('profiles').select(PROFILE_PUBLIC_COLUMNS).eq('status', 'approved').order('created_at').limit(200),
    selectAll((from, to) => db.from('albums').select('*, album_memories(count)').order('created_at', { ascending: false }).order('id').range(from, to)),
    db.from('events').select('*').or(eventFilter).order('event_date').order('event_time', { nullsFirst: true }).limit(1000),
  ])
  if (profiles.error) return loadFailed(profiles.error)

  // Albums are optional: if the albums migration hasn't been applied yet, the rest of the app keeps working.
  if (albums.error) console.error('[circle-api] albums unavailable (apply supabase/migrations/20260102000000_albums.sql):', albums.error.message)
  // Events are optional too: without the events migration the calendar still shows birthdays.
  if (events.error) console.error('[circle-api] events unavailable (apply supabase/migrations/20260104000000_events.sql):', events.error.message)

  // Album covers: the newest photo (not video) in each album, taken from the most recently added links.
  const covers = new Map<string, Row>()
  const albumRows = albums.error ? [] : (albums.data as Row[])
  if (albumRows.length) {
    const recent = await db.from('album_memories')
      .select('album_id, memories!inner(id, description, file_path, file_mime)')
      .not('memories.file_mime', 'like', 'video/%')
      .order('added_at', { ascending: false })
      .limit(Math.min(ROW_CHUNK, Math.max(20, albumRows.length * 5)))
    if (recent.error) console.error('[circle-api] album covers unavailable:', recent.error.message)
    else (recent.data as Row[]).forEach(r => { if (!covers.has(r.album_id)) covers.set(r.album_id, r.memories) })

    // The shared query above only looks at the newest links overall, so an album whose photos were added earlier than another
    // album's burst of uploads gets no cover, and a videos-only album never does. Look those albums up one by one: newest photo
    // first, then (if it holds no photo) its newest video, which the page shows as a first-frame thumbnail.
    const missing = albumRows.filter(a => !covers.has(a.id))
    await Promise.all(missing.map(async a => {
      const newest = (videosToo: boolean) => {
        const q = db.from('album_memories')
          .select('memories!inner(id, description, file_path, file_mime)')
          .eq('album_id', a.id)
        return (videosToo ? q : q.not('memories.file_mime', 'like', 'video/%'))
          .order('added_at', { ascending: false })
          .limit(1)
      }
      for (const videosToo of [false, true]) {
        const found = await newest(videosToo)
        if (found.error) { console.error('[circle-api] album cover lookup failed:', found.error.message); return }
        const memory = (found.data as Row[] | null)?.[0]?.memories
        if (memory) { covers.set(a.id, memory); return }
      }
    }))
  }

  const people = new Map((profiles.data as ProfileRow[]).map(p => [p.id, toPerson(p)]))
  return Response.json({
    user: toPerson(me),
    welcome: [],
    members: [...people.values()],
    eventsReady: !events.error,
    events: events.error ? [] : (events.data as Row[]).map(e => toEvent(e, people.get(e.author_id))),
    albumsReady: !albums.error,
    albums: albumRows.map(a => {
      const cover = covers.get(a.id)
      return {
        id: a.id,
        title: a.title,
        description: a.description ?? undefined,
        createdAt: a.created_at,
        authorId: a.author_id as string,
        author: people.get(a.author_id),
        memoryCount: Number(a.album_memories?.[0]?.count ?? 0),
        cover: cover ? { id: cover.id, url: mediaUrl(cover.file_path), alt: cover.description ?? undefined, mimeType: cover.file_mime } : undefined,
      }
    }),
  })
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
    let extra: Record<string, unknown> = {}

    /** Valid, de-duplicated memory ids from repeated `memory` fields that really exist; null if any is malformed. */
    const pickedMemoryIds = async () => {
      const raw = [...new Set(form.getAll('memory').map(v => String(v)))]
      if (raw.length > 200 || raw.some(id => !UUID.test(id))) return null
      if (!raw.length) return []
      const { data, error } = await db.from('memories').select('id').in('id', raw)
      if (error) throw error
      return (data as Row[]).map(r => r.id as string)
    }
    /** Loads an album and checks the caller may change it (creator or admin). */
    const ownedAlbum = async (id: string) => {
      if (!UUID.test(id)) return { error: fail('Invalid album.') }
      const { data, error } = await db.from('albums').select('id,author_id').eq('id', id).maybeSingle()
      if (error) throw error
      if (!data) return { error: fail('That album no longer exists.', 404) }
      if (data.author_id !== me.id && me.role !== 'admin') return { error: fail('Only the album’s creator can do that.', 403) }
      return { album: data as Row }
    }

    if (action === 'react') {
      // Memory reactions (a heart). Group-chat message reactions live in /chat-api and support many emojis.
      const memory = text('memory', 40)
      if (!UUID.test(memory)) return fail('Invalid reaction target.')
      const { data: existing } = await db.from('reactions').select('id').eq('author_id', me.id).eq('memory_id', memory).maybeSingle()
      if (existing) await db.from('reactions').delete().eq('id', existing.id)
      else {
        const { error } = await db.from('reactions').insert({ author_id: me.id, memory_id: memory, kind: 'love' })
        if (error) throw error
      }
    } else if (action === 'typing') {
      await db.from('profiles').update({ typing_at: new Date().toISOString() }).eq('id', me.id)
    } else if (action === 'settings') {
      if (!text('name')) return fail('Your real name is required.')
      const changes: Record<string, unknown> = { name: text('name', 80), bio: text('bio', 500) || null }
      if (form.has('username')) {
        const username = text('username', 40)
        if (!USERNAME.test(username)) return fail('A username is 2–40 letters, numbers, dots, dashes or underscores.')
        if (username !== me.username) {
          // Case-insensitive uniqueness check (escape LIKE wildcards; `_` is allowed in usernames). Your own row is ignored.
          const escaped = username.replace(/[\\%_]/g, '\\$&')
          const { data: taken, error: takenError } = await db.from('profiles').select('id').ilike('username', escaped).neq('id', me.id).limit(1)
          if (takenError) throw takenError
          if (taken?.length) return fail('That username is taken. Try another.')
          changes.username = username
        }
      }
      const { error } = await db.from('profiles').update(changes).eq('id', me.id)
      if (error) {
        if (error.code === '23505') return fail('That username is taken. Try another.') // lost a race with someone else
        throw error
      }
      extra = { message: changes.username ? `Profile updated. Your username is now @${changes.username}.` : 'Profile updated.' }
    } else if (action === 'change_password') {
      const current = text('currentPassword', 200)
      const next = text('newPassword', 200)
      if (!current) return fail('Enter your current password.')
      if (next.length < 8) return fail('Your new password must be at least 8 characters.')
      if (next === current) return fail('Choose a new password that is different from your current one.')
      if (next !== text('confirmPassword', 200)) return fail('The new passwords don’t match.')

      const { data: account, error: accountError } = await db.auth.admin.getUserById(me.id)
      if (accountError || !account.user?.email) throw accountError ?? new Error('Account not found.')
      // Verify the current password with a throwaway client so the visitor's own session cookies are untouched.
      const verifier = createClient(supabaseUrl(), supabaseAnonKey(), { auth: { autoRefreshToken: false, persistSession: false } })
      const check = await verifier.auth.signInWithPassword({ email: account.user.email, password: current })
      if (check.error || !check.data.user) return fail('Your current password is incorrect.', 403)
      await verifier.auth.signOut({ scope: 'local' })

      const updated = await db.auth.admin.updateUserById(me.id, { password: next })
      if (updated.error) {
        console.error('[circle-api] password update failed:', updated.error.message)
        return fail(/password/i.test(updated.error.message) ? updated.error.message : 'Your password couldn’t be changed. Please try again.', 400)
      }
      extra = { message: 'Password changed. Use your new password next time you sign in.' }
    } else if (action === 'upload' || action === 'avatar') {
      if (action === 'upload' && !isValidDate(text('date', 10))) return fail('Add a valid date.')

      // Files over ~3.5 MB (Vercel rejects request bodies over ~4.5 MB) are sent to Google Drive in chunks by the
      // browser via /upload-api; they arrive here as `path` (the Drive file ID). Small files still arrive as `file`.
      // Either way `path` is a Drive file ID (older rows still hold Supabase paths, see lib/media-storage.ts).
      const driveId = text('path', 128)
      let path: string
      let mime: string
      if (driveId) {
        const checked = await checkDriveUpload(me.id, driveId, action === 'avatar' ? 'avatar' : 'memory', action === 'avatar' ? ALLOWED_CHAT_IMAGE : ALLOWED_MEDIA)
        if (checked.error !== undefined) return fail(checked.error)
        path = driveId
        mime = checked.mime
      } else {
        const file = form.get('file')
        // No size limit on memories. This path only ever sees small files (the browser chunk-uploads anything over ~3.5 MB),
        // so the cap below is just a guard against a client that skips the chunked path and would be buffered in memory.
        if (!(file instanceof File) || !file.size || !ALLOWED_MEDIA.test(file.type)) return fail('Choose a photo or video (JPG, PNG, WebP, MP4, MOV, WebM).')
        if (file.size > INLINE_UPLOAD_MAX_BYTES) return fail('That file is too large to send in one piece. Refresh the page and try again.')
        if (action === 'avatar' && !file.type.startsWith('image/')) return fail('Your profile picture must be an image.')
        mime = file.type
        path = await storeMedia({ data: Buffer.from(await file.arrayBuffer()), mimeType: file.type, ext: safeExtension(file.name, file.type), owner: me.id, kind: action === 'avatar' ? 'avatar' : 'memory' })
      }

      if (action === 'avatar') {
        const { error } = await db.from('profiles').update({ avatar_path: path, avatar_mime: mime }).eq('id', me.id)
        if (error) {
          await removeMedia([path])
          throw error
        }
        if (me.avatar_path) await removeMedia([me.avatar_path])
      } else {
        // Memories are only ever ADDED here. There is deliberately no retention limit and no pruning of older memories:
        // the feed is unlimited and older photos are never deleted automatically (only their owner/admin can delete one).
        const { error } = await db.from('memories').insert({ author_id: me.id, description: text('description', 1000) || null, date: text('date', 10), file_path: path, file_mime: mime, file_alt: text('description', 200) || null })
        if (error) {
          await removeMedia([path])
          throw error
        }
      }
    } else if (action === 'delete_memory') {
      const id = text('memory', 40)
      if (!UUID.test(id)) return fail('Invalid memory.')
      const { data: memory, error } = await db.from('memories').select('id,author_id,file_path').eq('id', id).maybeSingle()
      if (error) throw error
      if (!memory) return fail('That photo has already been deleted.', 404)
      // Only the person who uploaded it may delete it.
      if (memory.author_id !== me.id) return fail('Only the person who shared this can delete it.', 403)
      // Row first (cascades to reactions + album links), then the stored file.
      const removed = await db.from('memories').delete().eq('id', id)
      if (removed.error) throw removed.error
      const cleanup = await removeMedia([memory.file_path as string])
      if (cleanup.failed) console.error('[circle-api] memory deleted but the file could not be removed from storage:', memory.file_path)
      extra = { message: 'Deleted from the circle.' }
    } else if (action === 'delete_memories') {
      // Bulk delete from multi-select. Only the person who shared a memory can delete it, so ids that belong to someone else
      // (or are already gone) are skipped and reported back instead of failing the whole request.
      const raw = [...new Set(form.getAll('memory').map(v => String(v)))]
      if (!raw.length || raw.length > 100 || raw.some(id => !UUID.test(id))) return fail('Invalid selection.')
      const { data: rows, error } = await db.from('memories').select('id,author_id,file_path').in('id', raw)
      if (error) throw error
      const mine = (rows as Row[]).filter(r => r.author_id === me.id)
      if (mine.length) {
        const removed = await db.from('memories').delete().in('id', mine.map(r => r.id as string)).eq('author_id', me.id)
        if (removed.error) throw removed.error
        const cleanup = await removeMedia(mine.map(r => r.file_path as string))
        if (cleanup.failed) console.error('[circle-api] memories deleted but some files could not be removed from storage')
      }
      const skipped = raw.length - mine.length
      extra = { deleted: mine.map(r => r.id as string), skipped, message: `Deleted ${mine.length} ${mine.length === 1 ? 'memory' : 'memories'}${skipped ? `. ${skipped} couldn’t be deleted (only the person who shared a memory can delete it).` : '.'}` }
    } else if (action === 'create_album') {
      const title = text('title', 80)
      if (!title) return fail('Give your album a name.')
      const ids = await pickedMemoryIds()
      if (!ids) return fail('Invalid memory selection.')
      const { data: album, error } = await db.from('albums').insert({ author_id: me.id, title, description: text('description', 500) || null }).select('id').single()
      if (error) throw error
      if (ids.length) {
        const linked = await db.from('album_memories').insert(ids.map(memory_id => ({ album_id: album.id, memory_id })))
        if (linked.error) {
          await db.from('albums').delete().eq('id', album.id)
          throw linked.error
        }
      }
      extra = { id: album.id, message: `Album “${title}” created.` }
    } else if (action === 'album_add') {
      const albumId = text('album', 40)
      if (!UUID.test(albumId)) return fail('Invalid album.')
      const { data: album, error: albumError } = await db.from('albums').select('id').eq('id', albumId).maybeSingle()
      if (albumError) throw albumError
      if (!album) return fail('That album no longer exists.', 404)
      const ids = await pickedMemoryIds()
      if (!ids) return fail('Invalid memory selection.')
      if (!ids.length) return fail('Pick at least one memory.')
      const { error } = await db.from('album_memories').upsert(ids.map(memory_id => ({ album_id: albumId, memory_id })), { onConflict: 'album_id,memory_id', ignoreDuplicates: true })
      if (error) throw error
      extra = { message: ids.length === 1 ? 'Added to the album.' : `Added ${ids.length} memories to the album.` }
    } else if (action === 'album_update') {
      // Stricter than album_remove / album_delete: only the person who made the album may rename it (admins included).
      const albumId = text('album', 40)
      if (!UUID.test(albumId)) return fail('Invalid album.')
      const { data: album, error: albumError } = await db.from('albums').select('id,author_id').eq('id', albumId).maybeSingle()
      if (albumError) throw albumError
      if (!album) return fail('That album no longer exists.', 404)
      if (album.author_id !== me.id) return fail('Only the person who created this album can edit it.', 403)
      const title = text('title', 80)
      if (!title) return fail('Give your album a name.')
      const { error } = await db.from('albums').update({ title, description: text('description', 500) || null }).eq('id', albumId)
      if (error) throw error
      extra = { message: 'Album updated.' }
    } else if (action === 'album_remove') {
      const owned = await ownedAlbum(text('album', 40))
      if (owned.error) return owned.error
      const memory = text('memory', 40)
      if (!UUID.test(memory)) return fail('Invalid memory.')
      const { error } = await db.from('album_memories').delete().eq('album_id', owned.album!.id).eq('memory_id', memory)
      if (error) throw error
      extra = { message: 'Removed from the album.' }
    } else if (action === 'album_delete') {
      const owned = await ownedAlbum(text('album', 40))
      if (owned.error) return owned.error
      const { error } = await db.from('albums').delete().eq('id', owned.album!.id)
      if (error) throw error
      extra = { message: 'Album deleted. Your memories are still in the circle.' }
    } else if (action === 'create_event') {
      const title = text('title', 100)
      const date = text('date', 10)
      const time = text('time', 5)
      const category = text('category', 20) || 'Hangout'
      if (!title) return fail('Give your event a title.')
      if (!isValidDate(date)) return fail('Pick a valid date for the event.')
      if (time && !isValidTime(time)) return fail('That time doesn’t look right. Use hours and minutes, like 18:30.')
      if (!(EVENT_CATEGORIES as readonly string[]).includes(category)) return fail('Pick a category from the list.')
      const isAdmin = me.role === 'admin'
      if (!isAdmin) {
        // Keep the review queue from being flooded by one person.
        const { count, error: countError } = await db.from('events').select('id', { count: 'exact', head: true }).eq('author_id', me.id).eq('status', 'pending')
        if (countError) throw countError
        if ((count ?? 0) >= 10) return fail('You already have 10 events waiting for approval. Please wait for the admin to review them first.')
      }
      // Members' events always start as pending. The admin is the reviewer, so their own events are published straight away.
      const { data: created, error } = await db.from('events').insert({
        author_id: me.id, title, event_date: date, event_time: time || null, category, notes: text('notes', 500) || null,
        status: isAdmin ? 'approved' : 'pending', reviewed_by: isAdmin ? me.id : null, reviewed_at: isAdmin ? new Date().toISOString() : null,
      }).select('id,status').single()
      if (error) throw error
      extra = { id: created.id, status: created.status, message: isAdmin ? `“${title}” is on the calendar.` : `Thanks! “${title}” is waiting for the admin’s approval.` }
    } else if (action === 'review_event') {
      if (me.role !== 'admin') return fail('Only the circle admin can approve or decline events.', 403)
      const id = text('event', 40)
      const decision = text('decision', 10)
      if (!UUID.test(id)) return fail('Invalid event.')
      if (decision !== 'approve' && decision !== 'reject') return fail('Choose approve or decline.')
      // Only pending events can be reviewed, so two quick clicks (or two admins) can't flip a decision by accident.
      const { data: reviewed, error } = await db.from('events')
        .update({ status: decision === 'approve' ? 'approved' : 'rejected', reviewed_by: me.id, reviewed_at: new Date().toISOString() })
        .eq('id', id).eq('status', 'pending').select('id,title').maybeSingle()
      if (error) throw error
      if (!reviewed) return fail('That event was already reviewed or no longer exists.', 409)
      extra = { message: decision === 'approve' ? `“${reviewed.title}” approved. It’s now on everyone’s calendar.` : `“${reviewed.title}” declined.` }
    } else if (action === 'delete_event') {
      const id = text('event', 40)
      if (!UUID.test(id)) return fail('Invalid event.')
      const { data: event, error } = await db.from('events').select('id,author_id').eq('id', id).maybeSingle()
      if (error) throw error
      if (!event) return fail('That event has already been removed.', 404)
      if (event.author_id !== me.id && me.role !== 'admin') return fail('Only the person who proposed this event, or the admin, can remove it.', 403)
      const removed = await db.from('events').delete().eq('id', id)
      if (removed.error) throw removed.error
      extra = { message: 'Event removed.' }
    } else return fail('Unknown action.')

    return Response.json({ ok: true, ...extra })
  } catch (error) {
    console.error('[circle-api]', error)
    return fail(setupHint(error) ?? 'Something went wrong. Please try again.', 500)
  }
}
