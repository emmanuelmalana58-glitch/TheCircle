import 'server-only'
import { Readable } from 'node:stream'
import { auth, drive as createDrive, type drive_v3 } from '@googleapis/drive'

/**
 * Server-only Google Drive storage for photos, videos and chat media.
 *
 * - Two auth modes, both from env vars only:
 *     1. OAuth refresh token of a normal Google account (GOOGLE_OAUTH_*): files are owned by that account and use its
 *        storage. This is what works with a personal Gmail / regular "My Drive" folder.
 *     2. Service account (GOOGLE_SERVICE_ACCOUNT_*): only works when the folder is inside a Shared Drive,
 *        because service accounts have no storage quota of their own.
 * - Every file lives directly inside ONE folder (GOOGLE_DRIVE_FOLDER_ID). Files are never made public;
 *   the browser only ever sees `/circle-media/<driveFileId>`, which checks the member session first
 *   and then streams the bytes from here.
 * - Reads verify that the file really is inside that folder, so a leaked/guessed ID of some other
 *   file the service account can see is never served.
 */

const SCOPES = ['https://www.googleapis.com/auth/drive']

/** Drive file IDs: URL-safe base64-ish, 20+ chars, never contain "/". (Legacy Supabase paths always contain "/".) */
export const DRIVE_ID = /^[A-Za-z0-9_-]{20,128}$/

export class DriveConfigError extends Error {}
/** Thrown when an upload fails; the message is safe to show to the user (setupHint passes it through). */
export class DriveStorageError extends Error {}

export type DriveFileMeta = { id: string; name: string; mimeType: string; size: number; appProperties?: Record<string, string> }

type Credentials = { client_email: string; private_key: string }

function required(name: string, value: string | undefined) {
  if (!value?.trim()) throw new DriveConfigError(`Missing environment variable ${name}. Copy .env.example to .env.local and fill it in.`)
  return value.trim()
}

/** .env files and hosting dashboards mangle the PEM key in different ways; undo the common ones. */
function normalizeKey(raw: string) {
  return raw.trim().replace(/^["']|["']$/g, '').replace(/\\n/g, '\n')
}

function credentials(): Credentials {
  const json = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
  if (json) {
    try {
      // Accept the raw JSON key file, or that same file base64-encoded (handy for hosts that dislike quotes/newlines).
      const parsed = JSON.parse(json.startsWith('{') ? json : Buffer.from(json, 'base64').toString('utf8'))
      return { client_email: required('client_email in GOOGLE_SERVICE_ACCOUNT_JSON', parsed.client_email), private_key: normalizeKey(required('private_key in GOOGLE_SERVICE_ACCOUNT_JSON', parsed.private_key)) }
    } catch (error) {
      if (error instanceof DriveConfigError) throw error
      throw new DriveConfigError('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON (or base64 of the JSON key file).')
    }
  }
  return {
    client_email: required('GOOGLE_SERVICE_ACCOUNT_EMAIL', process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL),
    private_key: normalizeKey(required('GOOGLE_PRIVATE_KEY', process.env.GOOGLE_PRIVATE_KEY)),
  }
}

export const driveFolderId = () => required('GOOGLE_DRIVE_FOLDER_ID', process.env.GOOGLE_DRIVE_FOLDER_ID)

/** OAuth mode is chosen as soon as any GOOGLE_OAUTH_* variable is set, so a half-filled config fails loudly instead of silently falling back. */
const usesOAuth = () => !!(process.env.GOOGLE_OAUTH_CLIENT_ID || process.env.GOOGLE_OAUTH_CLIENT_SECRET || process.env.GOOGLE_OAUTH_REFRESH_TOKEN)

function authClient() {
  if (usesOAuth()) {
    const oauth = new auth.OAuth2(
      required('GOOGLE_OAUTH_CLIENT_ID', process.env.GOOGLE_OAUTH_CLIENT_ID),
      required('GOOGLE_OAUTH_CLIENT_SECRET', process.env.GOOGLE_OAUTH_CLIENT_SECRET),
    )
    oauth.setCredentials({ refresh_token: required('GOOGLE_OAUTH_REFRESH_TOKEN', process.env.GOOGLE_OAUTH_REFRESH_TOKEN) })
    return oauth
  }
  return new auth.GoogleAuth({ credentials: credentials(), scopes: SCOPES })
}

let authInstance: ReturnType<typeof authClient> | undefined
const getAuth = () => (authInstance ??= authClient())

let client: drive_v3.Drive | undefined
function drive() {
  client ??= createDrive({ version: 'v3', auth: getAuth() })
  return client
}

/** A short-lived OAuth access token, for the few calls the googleapis client can't make for us (resumable uploads). */
async function accessToken() {
  const result = await (getAuth() as unknown as { getAccessToken(): Promise<string | null | undefined | { token?: string | null }> }).getAccessToken()
  const token = typeof result === 'string' ? result : result?.token
  if (!token) throw new Error('Could not get a Google access token.')
  return token
}

const statusOf = (error: unknown) => {
  const e = error as { code?: number | string; status?: number; response?: { status?: number } } | null
  return Number(e?.response?.status ?? e?.status ?? e?.code) || undefined
}
const reasonOf = (error: unknown) => {
  const e = error as { errors?: { reason?: string }[]; response?: { data?: { error?: { errors?: { reason?: string }[] } } } } | null
  return e?.errors?.[0]?.reason ?? e?.response?.data?.error?.errors?.[0]?.reason
}

/** Turns Google's errors into something the developer can act on. Never includes credentials. */
export function driveHint(error: unknown): string | null {
  if (error instanceof DriveConfigError) return `${error.message} Then restart "npm run dev".`
  const message = String((error as { message?: string } | null)?.message ?? '')
  const status = statusOf(error)
  const reason = reasonOf(error)
  if (reason === 'storageQuotaExceeded' || /storage ?quota|storageQuotaExceeded|Service Accounts do not have storage quota/i.test(message))
    return usesOAuth()
      ? 'Your Google account is out of Drive storage. Free up space or use another account.'
      : 'Google Drive refused the upload: service accounts have no storage of their own. Use the OAuth setup (GOOGLE_OAUTH_* in .env.example), or put the folder inside a Shared Drive; see the README section “Google Drive storage”.'
  if (usesOAuth() && /invalid_grant|invalid_client|unauthorized_client/i.test(message))
    return 'Google rejected the OAuth login. The refresh token may have expired or been revoked (tokens expire after 7 days while the OAuth consent screen is in “Testing”). Publish the consent screen, run "npm run drive-token" again, update GOOGLE_OAUTH_REFRESH_TOKEN, then restart "npm run dev".'
  if (/invalid_grant|invalid_client|unauthorized_client|DECODER|PEM|private key|no start line/i.test(message))
    return 'Google rejected the service account credentials. Check GOOGLE_SERVICE_ACCOUNT_EMAIL / GOOGLE_PRIVATE_KEY in .env.local (keep the \\n line breaks), then restart "npm run dev".'
  if (status === 404 && /folder/i.test(message)) return 'The Google Drive folder was not found. Check GOOGLE_DRIVE_FOLDER_ID and that the folder is shared with the service account.'
  if (status === 403 && /Drive API has not been used|accessNotConfigured|disabled/i.test(message))
    return 'The Google Drive API is not enabled for this Google Cloud project. Enable "Google Drive API" in the Cloud console, wait a minute, and retry.'
  if (status === 403 || status === 404) return 'Google Drive denied access. Make sure the folder belongs to (or is shared as Editor with) the Google account / service account you configured.'
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|fetch failed|network/i.test(message)) return 'Can’t reach Google Drive from the server. Check the internet connection.'
  return null
}

/** Upload a file into the configured folder. Returns the Drive file ID, which is what gets stored in the database. */
export async function driveUpload(input: { data: Buffer; mimeType: string; name: string; appProperties?: Record<string, string> }): Promise<string> {
  const { data } = await drive().files.create({
    requestBody: { name: input.name, parents: [driveFolderId()], mimeType: input.mimeType, appProperties: input.appProperties },
    media: { mimeType: input.mimeType, body: Readable.from(input.data) },
    fields: 'id',
    supportsAllDrives: true,
  })
  if (!data.id) throw new Error('Google Drive did not return a file ID.')
  return data.id
}

// Video seeking fires many Range requests for one file; remember its metadata briefly instead of asking Drive every time.
const META_TTL_MS = 5 * 60_000
const META_MAX = 500
const metaCache = new Map<string, { at: number; meta: DriveFileMeta | null }>()

/** File metadata, or null if the file doesn't exist, was trashed, or is not inside our folder. */
export async function driveStat(id: string): Promise<DriveFileMeta | null> {
  if (!DRIVE_ID.test(id)) return null
  const hit = metaCache.get(id)
  if (hit && Date.now() - hit.at < META_TTL_MS) return hit.meta

  let meta: DriveFileMeta | null = null
  try {
    const { data } = await drive().files.get({ fileId: id, fields: 'id,name,mimeType,size,parents,trashed,appProperties', supportsAllDrives: true })
    if (!data.trashed && data.parents?.includes(driveFolderId())) {
      meta = { id: data.id!, name: data.name ?? id, mimeType: data.mimeType ?? 'application/octet-stream', size: Number(data.size ?? 0), appProperties: (data.appProperties as Record<string, string> | null | undefined) ?? undefined }
    }
  } catch (error) {
    if (statusOf(error) !== 404) throw error
  }
  if (metaCache.size >= META_MAX) metaCache.delete(metaCache.keys().next().value!)
  metaCache.set(id, { at: Date.now(), meta })
  return meta
}

/** Parses a single `bytes=a-b` / `bytes=a-` / `bytes=-n` range. Returns null for anything unusual (we then serve the whole file). */
export function parseRange(header: string | null, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '')
  if (!m || (!m[1] && !m[2]) || !size) return null
  let start: number
  let end: number
  if (!m[1]) {
    const tail = Number(m[2])
    if (!tail) return 'unsatisfiable'
    start = Math.max(0, size - tail)
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  }
  return start >= size || start > end ? 'unsatisfiable' : { start, end }
}

/** Streams the file (optionally a byte range) so large videos never sit in memory and the browser can seek. */
export async function driveOpen(meta: DriveFileMeta, range: { start: number; end: number } | null, signal?: AbortSignal) {
  const res = await drive().files.get(
    { fileId: meta.id, alt: 'media', supportsAllDrives: true },
    { responseType: 'stream', headers: range ? { Range: `bytes=${range.start}-${range.end}` } : undefined, signal },
  )
  const stream = res.data as unknown as Readable
  return { stream, partial: res.status === 206 }
}

/** Permanently delete a file. A file that is already gone counts as success. */
export async function driveDelete(id: string) {
  if (!DRIVE_ID.test(id)) return
  try {
    await drive().files.delete({ fileId: id, supportsAllDrives: true })
  } catch (error) {
    if (statusOf(error) !== 404) throw error
  } finally {
    metaCache.delete(id)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Chunked ("resumable") uploads for big files.
// Vercel functions reject request bodies over ~4.5 MB, so the browser sends big files to /upload-api/chunk in
// pieces of CHUNK_BYTES and the server forwards each piece to a Drive resumable-upload session.
// ---------------------------------------------------------------------------------------------------------------------

/** Drive wants every chunk except the last to be a multiple of 256 KiB. 3 MiB stays well below Vercel's 4.5 MB body limit. */
export const CHUNK_BYTES = 12 * 256 * 1024

const SESSION_PREFIX = 'https://www.googleapis.com/upload/drive/v3/files?'
/** Only ever forward chunks to a real Drive upload session (never to an arbitrary URL the browser supplies). */
export const isDriveSession = (url: string) => url.length < 2000 && url.startsWith(SESSION_PREFIX) && url.includes('upload_id=')

const failure = async (what: string, res: Response) => {
  const body = (await res.text().catch(() => '')).slice(0, 500)
  return Object.assign(new Error(`${what}: ${res.status} ${body}`), { status: res.status })
}

/** Opens a resumable upload session inside our folder and returns its (secret) URL. */
export async function driveStartResumable(input: { name: string; mimeType: string; size: number; appProperties?: Record<string, string> }): Promise<string> {
  const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await accessToken()}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': input.mimeType,
      'X-Upload-Content-Length': String(input.size),
    },
    body: JSON.stringify({ name: input.name, parents: [driveFolderId()], mimeType: input.mimeType, appProperties: input.appProperties }),
  })
  if (!res.ok) throw await failure('Drive could not start the upload', res)
  const session = res.headers.get('location')
  if (!session || !isDriveSession(session)) throw new Error('Google Drive did not return an upload session.')
  return session
}

/** Sends one chunk. `next` is the first byte Drive still needs; `done` carries the finished file's ID. */
export async function driveSendChunk(session: string, chunk: Buffer, start: number, total: number): Promise<{ done: false; next: number } | { done: true; id: string }> {
  const res = await fetch(session, {
    method: 'PUT',
    headers: { 'Content-Range': `bytes ${start}-${start + chunk.length - 1}/${total}` },
    body: chunk,
  })
  if (res.status === 308) {
    const received = /bytes=0-(\d+)/.exec(res.headers.get('range') ?? '')
    return { done: false, next: received ? Number(received[1]) + 1 : 0 }
  }
  if (!res.ok) throw await failure('Drive rejected an upload chunk', res)
  const json = (await res.json().catch(() => null)) as { id?: string } | null
  if (!json?.id) throw new Error('Google Drive did not return a file ID.')
  return { done: true, id: json.id }
}
