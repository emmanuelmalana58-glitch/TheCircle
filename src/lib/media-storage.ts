import 'server-only'
import { Readable } from 'node:stream'
import { DRIVE_ID, DriveStorageError, driveDelete, driveHint, driveOpen, driveStat, driveUpload, parseRange } from './google-drive'

/**
 * One place for every route to store, serve and delete member media. Everything lives in Google Drive; the value saved in
 * `file_path` / `avatar_path` / `media_path` is the Drive file ID. Supabase Storage is not used at all.
 * (Rows from before the move still hold "<userId>/<uuid>.jpg" paths until `npm run migrate-media` has copied them to Drive.)
 */

const SAFE_SERVED_TYPE = /^(image|video|audio)\/[\w.+-]+$/

/** Upload a file. `owner` and `kind` only label the file inside Drive so the folder stays understandable. */
export async function storeMedia(input: { data: Buffer; mimeType: string; ext: string; owner: string; kind: 'memory' | 'avatar' | 'chat' }): Promise<string> {
  try {
    return await driveUpload({
      data: input.data,
      mimeType: input.mimeType,
      name: `${input.kind}-${input.owner}-${crypto.randomUUID()}.${input.ext}`,
      appProperties: { app: 'circle', kind: input.kind, owner: input.owner },
    })
  } catch (error) {
    console.error('[media-storage] Drive upload failed:', (error as Error)?.message ?? error)
    throw new DriveStorageError(driveHint(error) ?? 'Your file couldn’t be saved to Google Drive. Please try again.', { cause: error })
  }
}

/** Deletes stored files (Drive or legacy). Never throws: returns how many failed so callers can log, since the DB row is already gone. */
export async function removeMedia(refs: (string | null | undefined)[]): Promise<{ failed: number; error?: unknown }> {
  // Drive IDs only: an old Supabase-style path (contains "/") is skipped, since nothing is stored there any more.
  const list = [...new Set(refs.filter((r): r is string => !!r && DRIVE_ID.test(r)))]
  const results = await Promise.allSettled(list.map(driveDelete))
  const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
  failures.forEach(f => console.error('[media-storage] cleanup failed:', f.reason?.message ?? f.reason))
  return { failed: failures.length, error: failures[0]?.reason }
}

/** Streams a stored file to the browser, with Range support so <video> / <audio> can seek. Caller must have checked the session. */
export async function serveMedia(ref: string, request: Request): Promise<Response> {
  const download = new URL(request.url).searchParams.has('download')

  if (!DRIVE_ID.test(ref)) return new Response('Not found', { status: 404 })
  const meta = await driveStat(ref)
  if (!meta || !SAFE_SERVED_TYPE.test(meta.mimeType)) return new Response('Not found', { status: 404 })

  const range = parseRange(request.headers.get('range'), meta.size)
  if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${meta.size}` } })

  const { stream, partial } = await driveOpen(meta, range, request.signal)
  const headers = new Headers({
    'Content-Type': meta.mimeType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600', // a Drive file ID never changes its contents
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${meta.name.replace(/[^\w.\-]/g, '_')}"`,
  })
  if (range && partial) {
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${meta.size}`)
    headers.set('Content-Length', String(range.end - range.start + 1))
  } else if (meta.size) headers.set('Content-Length', String(meta.size))

  return new Response(Readable.toWeb(stream) as ReadableStream, { status: range && partial ? 206 : 200, headers })
}
