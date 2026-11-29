import { adminClient } from '@/lib/supabase/admin'
import { removeMedia } from '@/lib/media-storage'
import { getAdmin, type ProfileRow } from '@/lib/session'
import { MEMORY_CURSOR, UUID, mediaUrl, olderThanCursor, sameOrigin, setupHint, toEvent } from '@/lib/circle-shared'

type Row = Record<string, any>
const fail = (error: string, status = 400) => Response.json({ error }, { status })

/** The memories list is paged (newest first), so there is no cap on how many memories the admin can reach. */
const MEMORY_PAGE = 60

export async function GET(request: Request) {
  const admin = await getAdmin()
  if (!admin) return fail('Admin access required.', 403)

  const db = adminClient()

  // GET /admin-api?memoriesBefore=<cursor>: one older page of memories ("Load more" in the dashboard).
  const before = new URL(request.url).searchParams.get('memoriesBefore')
  if (before) {
    const cursor = MEMORY_CURSOR.exec(before)
    if (!cursor) return fail('Invalid page.')
    const [page, people] = await Promise.all([
      db.from('memories').select('*').or(olderThanCursor(cursor)).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(MEMORY_PAGE + 1),
      db.from('profiles').select('id,name').limit(500),
    ])
    if (page.error || people.error) {
      console.error('[admin-api]', page.error ?? people.error)
      return fail(setupHint(page.error ?? people.error) ?? 'Could not load admin data.', 500)
    }
    const authors = new Map((people.data as Row[]).map(p => [p.id, p.name as string]))
    const rows = page.data as Row[]
    return Response.json({ memories: rows.slice(0, MEMORY_PAGE).map(m => memoryItem(m, authors)), hasMore: rows.length > MEMORY_PAGE })
  }

  const [profiles, memories, messages, events, messageCount] = await Promise.all([
    db.from('profiles').select('*').order('created_at', { ascending: false }).limit(500),
    db.from('memories').select('*', { count: 'exact' }).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(MEMORY_PAGE + 1),
    db.from('messages').select('*').order('created_at', { ascending: false }).limit(200),
    db.from('events').select('*').order('event_date', { ascending: false }).limit(300),
    db.from('messages').select('id', { count: 'exact', head: true }),
  ])
  // Events are optional: if the events migration isn't applied yet, the rest of the dashboard still loads.
  if (events.error) console.error('[admin-api] events unavailable (apply supabase/migrations/20260104000000_events.sql):', events.error.message)
  const eventRows = events.error ? [] : (events.data as Row[])
  if (profiles.error || memories.error || messages.error) {
    console.error('[admin-api]', profiles.error ?? memories.error ?? messages.error)
    return fail(setupHint(profiles.error ?? memories.error ?? messages.error) ?? 'Could not load admin data.', 500)
  }
  const rows = profiles.data as ProfileRow[]
  const names = new Map(rows.map(p => [p.id, p.name]))

  return Response.json({
    admin: { id: admin.id, name: admin.name, email: admin.email },
    stats: {
      members: rows.filter(p => p.status === 'approved').length,
      pending: rows.filter(p => p.status === 'pending').length,
      memories: memories.count ?? memories.data.length, // the real total, not just the page that was loaded
      messages: messageCount.count ?? messages.data.length,
      pendingEvents: eventRows.filter(e => e.status === 'pending').length,
    },
    members: rows.map(p => ({
      id: p.id, name: p.name, username: p.username, email: p.email, role: p.role, status: p.status,
      birthday: p.birthday, createdAt: p.created_at, avatarUrl: mediaUrl(p.avatar_path),
    })),
    memories: (memories.data as Row[]).slice(0, MEMORY_PAGE).map(m => memoryItem(m, names)),
    memoriesHasMore: (memories.data as Row[]).length > MEMORY_PAGE,
    messages: (messages.data as Row[]).map(m => ({ id: m.id, text: m.unsent_at ? '(unsent by author)' : m.kind === 'voice' ? '🎤 Voice message' : m.kind === 'poll' ? `📊 Poll: ${m.text}` : m.kind === 'image' ? `📷 Photo${m.text ? `: ${m.text}` : ''}` : m.text, author: names.get(m.author_id) ?? 'Unknown', createdAt: m.created_at })),
    eventsReady: !events.error,
    events: eventRows.map(e => ({ ...toEvent(e), author: names.get(e.author_id) ?? 'Unknown' })),
  })
}

const memoryItem = (m: Row, names: Map<string, string>) => ({
  id: m.id, description: m.description ?? '', date: m.date, author: names.get(m.author_id) ?? 'Unknown',
  url: mediaUrl(m.file_path), mime: m.file_mime, createdAt: m.created_at,
})

export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail('Invalid request origin.', 403)
    const admin = await getAdmin()
    if (!admin) return fail('Admin access required.', 403)

    const body = await request.json().catch(() => null) as { action?: string; id?: string; status?: string; decision?: string } | null
    const id = body?.id ?? ''
    if (!body?.action || !UUID.test(id)) return fail('Invalid request.')
    const db = adminClient()

    if (body.action === 'setStatus' || body.action === 'removeMember') {
      if (id === admin.id) return fail('You can’t change your own account here.')
      const { data: target } = await db.from('profiles').select('*').eq('id', id).maybeSingle()
      if (!target) return fail('Member not found.', 404)
      if ((target as ProfileRow).role === 'admin') return fail('Admin accounts can’t be changed from here.')

      if (body.action === 'setStatus') {
        if (!['approved', 'declined', 'pending'].includes(body.status ?? '')) return fail('Invalid status.')
        const { error } = await db.from('profiles').update({ status: body.status }).eq('id', id)
        if (error) throw error
      } else {
        const { data: files } = await db.from('memories').select('file_path').eq('author_id', id)
        // Chat photos/voice notes are files too; collect them before the cascade deletes the rows.
        const { data: chatFiles } = await db.from('messages').select('media_path').eq('author_id', id).not('media_path', 'is', null)
        const paths = [...(files ?? []).map(f => f.file_path as string), ...(chatFiles ?? []).map(f => f.media_path as string), (target as ProfileRow).avatar_path].filter((p): p is string => !!p)
        const { error } = await db.auth.admin.deleteUser(id) // cascades to profile, memories, messages, reactions
        if (error) throw error
        if (paths.length) await removeMedia(paths) // after the rows are gone, so a failed account delete never leaves broken media
      }
    } else if (body.action === 'removeMemory') {
      const { data: memory } = await db.from('memories').select('file_path').eq('id', id).maybeSingle()
      if (!memory) return fail('Memory not found.', 404)
      const { error } = await db.from('memories').delete().eq('id', id)
      if (error) throw error
      await removeMedia([memory.file_path])
    } else if (body.action === 'reviewEvent') {
      if (body.decision !== 'approve' && body.decision !== 'reject') return fail('Choose approve or decline.')
      // Only pending events can be reviewed, so a double click can't flip a decision.
      const { data: reviewed, error } = await db.from('events')
        .update({ status: body.decision === 'approve' ? 'approved' : 'rejected', reviewed_by: admin.id, reviewed_at: new Date().toISOString() })
        .eq('id', id).eq('status', 'pending').select('id').maybeSingle()
      if (error) throw error
      if (!reviewed) return fail('That event was already reviewed or no longer exists.', 409)
    } else if (body.action === 'removeEvent') {
      const { error } = await db.from('events').delete().eq('id', id)
      if (error) throw error
    } else if (body.action === 'removeMessage') {
      const { data: message } = await db.from('messages').select('media_path').eq('id', id).maybeSingle()
      const { error } = await db.from('messages').delete().eq('id', id) // cascades to reactions, polls and votes
      if (error) throw error
      if (message?.media_path) await removeMedia([message.media_path as string])
    } else return fail('Unknown action.')

    return Response.json({ ok: true })
  } catch (error) {
    console.error('[admin-api]', error)
    return fail(setupHint(error) ?? 'Something went wrong. Please try again.', 500)
  }
}
