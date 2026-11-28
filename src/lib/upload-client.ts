'use client'

/** Vercel functions reject request bodies over ~4.5 MB; anything above this is sent to Google Drive in chunks instead. */
export const DIRECT_UPLOAD_THRESHOLD = 3.5 * 1024 * 1024

export const needsDirectUpload = (file: Blob) => file.size > DIRECT_UPLOAD_THRESHOLD

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Uploads one big file to Google Drive (through /upload-api, in chunks small enough for Vercel) and returns the Drive file ID,
 * which the caller then passes to circle-api / chat-api (as `path` / `mediaPath`).
 */
export async function uploadDirect(file: File, kind: 'memory' | 'avatar' | 'chat'): Promise<string> {
  const start = await fetch('/upload-api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind, name: file.name, type: file.type, size: file.size }),
  })
  const opened = await start.json().catch(() => null)
  if (start.status === 401) { window.location.replace('/login'); throw new Error('Please sign in again.') }
  if (!start.ok || !opened?.session || !opened?.chunkSize) throw new Error(opened?.error || 'Could not start the upload. Please try again.')

  const chunkSize = Number(opened.chunkSize)
  let offset = 0
  let failures = 0
  // Hard stop so a misbehaving connection can never loop forever.
  for (let turns = 0; turns < Math.ceil(file.size / chunkSize) + 20; turns++) {
    const piece = file.slice(offset, Math.min(offset + chunkSize, file.size))
    let result: { done?: boolean; id?: string; next?: number; error?: string } | null = null
    let status = 0
    try {
      const res = await fetch(`/upload-api/chunk?session=${encodeURIComponent(opened.session)}&start=${offset}&total=${file.size}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: piece,
      })
      status = res.status
      result = await res.json().catch(() => null)
    } catch { /* network hiccup: retried below */ }

    if (status === 401) { window.location.replace('/login'); throw new Error('Please sign in again.') }
    if (status >= 200 && status < 300 && result) {
      if (result.done && result.id) return result.id
      // Continue from the byte Google says it still needs (normally just the end of this chunk).
      offset = Math.max(0, Math.min(Number(result.next) || 0, file.size - 1))
      failures = 0
      continue
    }
    // 4xx means the server refused it for good; network errors and 5xx are retried a couple of times.
    if (status >= 400 && status < 500) throw new Error(result?.error || 'The upload failed. Please try again.')
    if (++failures > 2) throw new Error(result?.error || 'The upload was interrupted. Check your connection and try again.')
    await sleep(800 * failures)
  }
  throw new Error('The upload didn’t finish. Please try again.')
}
