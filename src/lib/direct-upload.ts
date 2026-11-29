import 'server-only'
import { CHUNK_BYTES, DRIVE_ID, DriveStorageError, driveHint, driveSendChunk, driveStartResumable, driveStat, isDriveSession } from './google-drive'
import { removeMedia } from './media-storage'

/**
 * Big uploads on Vercel. Vercel functions reject request bodies over ~4.5 MB, so files above ~3.5 MB are sent by the
 * browser in 3 MiB chunks:  /upload-api (start a Drive upload session)  ->  /upload-api/chunk (forward each piece)
 * ->  the normal route (circle-api / chat-api) receives the finished Drive file ID and calls checkDriveUpload().
 */

export type UploadKind = 'memory' | 'avatar' | 'chat'

const MB = 1024 * 1024
/** Google Drive's own per-file ceiling (5 TB). Memories (photos AND videos) have no app-level size limit; only Drive's applies. */
export const DRIVE_MAX_FILE_BYTES = 5 * 1024 ** 4
export const UPLOAD_MAX_BYTES: Record<UploadKind, number> = { memory: DRIVE_MAX_FILE_BYTES, avatar: 30 * MB, chat: 15 * MB }
export const MAX_UPLOAD_BYTES = Math.max(...Object.values(UPLOAD_MAX_BYTES))
export { CHUNK_BYTES, isDriveSession }

const TOO_BIG: Record<UploadKind, string> = {
  memory: 'That file is larger than Google Drive allows (5 TB).',
  avatar: 'Choose a profile picture smaller than 30 MB.',
  chat: 'Choose a photo (JPG, PNG, WebP, GIF or HEIC) smaller than 15 MB.',
}

/** Opens a Drive upload session for one file. Returns the session URL, which only /upload-api/chunk may use. */
export async function startDriveUpload(input: { owner: string; kind: UploadKind; name: string; mimeType: string; ext: string; size: number }) {
  try {
    return await driveStartResumable({
      name: `${input.kind}-${input.owner}-${crypto.randomUUID()}.${input.ext}`,
      mimeType: input.mimeType,
      size: input.size,
      appProperties: { app: 'circle', kind: input.kind, owner: input.owner },
    })
  } catch (error) {
    console.error('[direct-upload] could not start Drive upload:', (error as Error)?.message ?? error)
    throw new DriveStorageError(driveHint(error) ?? 'Your file couldn’t be saved to Google Drive. Please try again.', { cause: error })
  }
}

export async function sendDriveChunk(session: string, chunk: Buffer, start: number, total: number) {
  try {
    return await driveSendChunk(session, chunk, start, total)
  } catch (error) {
    console.error('[direct-upload] chunk failed:', (error as Error)?.message ?? error)
    throw new DriveStorageError(driveHint(error) ?? 'The upload to Google Drive failed. Please try again.', { cause: error })
  }
}

/**
 * Confirms that `id` is a finished upload made by THIS user for `kind` (we stamped the owner and kind on the Drive file
 * when the session was opened), inside our folder, and that its type and size are allowed. A bad file is deleted again.
 */
export async function checkDriveUpload(
  userId: string,
  id: string,
  kind: UploadKind,
  allowedMime: RegExp,
): Promise<{ mime: string; error?: undefined } | { error: string; mime?: undefined }> {
  if (!DRIVE_ID.test(id)) return { error: 'That upload isn’t valid. Please try again.' }
  const meta = await driveStat(id)
  if (!meta) return { error: 'The upload didn’t finish. Please try again.' }
  if (meta.appProperties?.owner !== userId || meta.appProperties?.kind !== kind) return { error: 'That upload isn’t valid. Please try again.' }

  const mime = meta.mimeType.split(';')[0].trim().toLowerCase()
  if (!allowedMime.test(mime) || !meta.size || meta.size > UPLOAD_MAX_BYTES[kind]) {
    await removeMedia([id])
    return { error: TOO_BIG[kind] }
  }
  return { mime }
}
