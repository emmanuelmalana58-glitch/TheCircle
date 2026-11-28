import { getMember } from '@/lib/session'
import { serveMedia } from '@/lib/media-storage'

// googleapis needs Node APIs, and every response depends on the signed-in member.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Members-only media. Checks the session, then streams the file from Google Drive through this server
 * (Drive files are private to the service account, so the browser can't fetch them directly).
 * Supports HTTP Range so large videos start quickly and can be seeked.
 * Files uploaded before the move to Drive still live in Supabase Storage and are redirected to a signed URL.
 */
export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const member = await getMember()
  if (!member) return new Response('Sign in to view this.', { status: 401 })

  const { path } = await params
  if (!path.length || path.some(part => !/^[\w.\-]+$/.test(part) || part === '..')) return new Response('Not found', { status: 404 })

  try {
    return await serveMedia(path.join('/'), request)
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 })
    console.error('[circle-media]', (error as Error)?.message ?? error)
    return new Response('This file couldn’t be loaded right now.', { status: 502 })
  }
}
