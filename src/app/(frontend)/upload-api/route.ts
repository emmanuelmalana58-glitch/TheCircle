import { getMember } from '@/lib/session'
import { ALLOWED_CHAT_IMAGE, ALLOWED_MEDIA, safeExtension, sameOrigin, setupHint } from '@/lib/circle-shared'
import { CHUNK_BYTES, UPLOAD_MAX_BYTES, startDriveUpload, type UploadKind } from '@/lib/direct-upload'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const fail = (error: string, status = 400) => Response.json({ error }, { status })

/**
 * Step 1 of a big upload. Vercel functions can't receive request bodies over ~4.5 MB, so for files above ~3.5 MB the browser
 * asks here for a Google Drive upload session, then sends the file in chunks to /upload-api/chunk. The file only becomes a
 * memory, avatar or chat photo once circle-api / chat-api verify it and reference its Drive file ID.
 */
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail('Invalid request origin.', 403)
    const me = await getMember()
    if (!me) return fail('Sign in with an approved account to continue.', 401)

    const body = (await request.json().catch(() => null)) as { kind?: unknown; name?: unknown; type?: unknown; size?: unknown } | null
    const kind = body?.kind
    if (kind !== 'memory' && kind !== 'avatar' && kind !== 'chat') return fail('Unknown upload type.')
    const mime = String(body?.type ?? '').split(';')[0].trim().toLowerCase()
    const name = String(body?.name ?? '').slice(0, 200)
    const size = Number(body?.size)

    const allowed = kind === 'chat' ? ALLOWED_CHAT_IMAGE.test(mime) : kind === 'avatar' ? ALLOWED_MEDIA.test(mime) && mime.startsWith('image/') : ALLOWED_MEDIA.test(mime)
    if (!allowed) return fail(kind === 'memory' ? 'Choose a photo or video (JPG, PNG, WebP, MP4, MOV, WebM).' : 'Choose a photo (JPG, PNG, WebP, GIF or HEIC).')
    if (!Number.isInteger(size) || size <= 0) return fail('That file is empty.')
    if (size > UPLOAD_MAX_BYTES[kind as UploadKind]) return fail(kind === 'chat' ? 'Photos can be up to 15 MB.' : kind === 'avatar' ? 'Profile pictures can be up to 30 MB.' : 'That file is larger than Google Drive allows (5 TB).')

    const session = await startDriveUpload({ owner: me.id, kind: kind as UploadKind, name, mimeType: mime, ext: safeExtension(name, mime), size })
    return Response.json({ session, chunkSize: CHUNK_BYTES })
  } catch (error) {
    console.error('[upload-api]', (error as Error)?.message ?? error)
    return fail(setupHint(error) ?? 'Could not start the upload. Please try again.', 500)
  }
}
