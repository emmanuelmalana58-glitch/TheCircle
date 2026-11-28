import { getMember } from '@/lib/session'
import { sameOrigin, setupHint } from '@/lib/circle-shared'
import { CHUNK_BYTES, MAX_UPLOAD_BYTES, isDriveSession, sendDriveChunk } from '@/lib/direct-upload'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const fail = (error: string, status = 400) => Response.json({ error }, { status })

/**
 * Step 2 of a big upload: forwards ONE chunk (at most 3 MiB, so it fits Vercel's request-body limit) to the Google Drive
 * upload session opened by /upload-api. Query: session, start (first byte of this chunk), total (file size).
 * Replies { done: false, next } (send the chunk starting at `next`) or { done: true, id } (the Drive file ID).
 */
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return fail('Invalid request origin.', 403)
    const me = await getMember()
    if (!me) return fail('Sign in with an approved account to continue.', 401)

    const params = new URL(request.url).searchParams
    const session = params.get('session') ?? ''
    const start = Number(params.get('start'))
    const total = Number(params.get('total'))
    if (!isDriveSession(session)) return fail('Invalid upload session.')
    if (!Number.isInteger(start) || !Number.isInteger(total) || start < 0 || total <= 0 || total > MAX_UPLOAD_BYTES || start >= total) return fail('Invalid upload range.')

    const chunk = Buffer.from(await request.arrayBuffer())
    if (!chunk.length || chunk.length > CHUNK_BYTES || start + chunk.length > total) return fail('Invalid upload chunk.')
    // Every chunk except the last must be a multiple of 256 KiB (a Google Drive rule).
    if (start + chunk.length < total && chunk.length % (256 * 1024) !== 0) return fail('Invalid upload chunk size.')

    return Response.json(await sendDriveChunk(session, chunk, start, total))
  } catch (error) {
    console.error('[upload-api/chunk]', (error as Error)?.message ?? error)
    return fail(setupHint(error) ?? 'The upload failed. Please try again.', 500)
  }
}
