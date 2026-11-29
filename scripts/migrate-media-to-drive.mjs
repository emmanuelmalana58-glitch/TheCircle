// One-time helper: copies every photo / video / voice note / avatar that is still in Supabase Storage (the old private
// "media" bucket) into your Google Drive folder, then points the database row at the new Drive file ID.
//
//   npm run migrate-media                      -> DRY RUN: lists what would be moved, changes nothing
//   npm run migrate-media -- --apply           -> copies to Drive and updates the database rows
//   npm run migrate-media -- --apply --delete-source
//                                              -> additionally deletes each Supabase file after its row was updated,
//                                                 and removes the (then empty) bucket at the end
//
// Needs .env.local with the Supabase keys and the same GOOGLE_* variables the website uses. Safe to re-run:
// rows that already hold a Drive ID are skipped, and a row is only updated after its Drive upload succeeded.
import { createClient } from '@supabase/supabase-js'
import { auth, drive as createDrive } from '@googleapis/drive'

const APPLY = process.argv.includes('--apply')
const DELETE_SOURCE = process.argv.includes('--delete-source')
const BUCKET = 'media'
const DRIVE_ID = /^[A-Za-z0-9_-]{20,128}$/

const need = name => {
  const v = process.env[name]?.trim()
  if (!v) { console.error(`Missing ${name} in .env.local`); process.exit(1) }
  return v
}

const supabase = createClient(need('NEXT_PUBLIC_SUPABASE_URL'), (process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY)?.trim() ?? need('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { autoRefreshToken: false, persistSession: false },
})

const folderId = need('GOOGLE_DRIVE_FOLDER_ID')
function authClient() {
  if (process.env.GOOGLE_OAUTH_CLIENT_ID || process.env.GOOGLE_OAUTH_CLIENT_SECRET || process.env.GOOGLE_OAUTH_REFRESH_TOKEN) {
    const oauth = new auth.OAuth2(need('GOOGLE_OAUTH_CLIENT_ID'), need('GOOGLE_OAUTH_CLIENT_SECRET'))
    oauth.setCredentials({ refresh_token: need('GOOGLE_OAUTH_REFRESH_TOKEN') })
    return oauth
  }
  const json = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
  const key = json
    ? JSON.parse(json.startsWith('{') ? json : Buffer.from(json, 'base64').toString('utf8'))
    : { client_email: need('GOOGLE_SERVICE_ACCOUNT_EMAIL'), private_key: need('GOOGLE_PRIVATE_KEY') }
  return new auth.GoogleAuth({ credentials: { client_email: key.client_email, private_key: key.private_key.trim().replace(/^["']|["']$/g, '').replace(/\\n/g, '\n') }, scopes: ['https://www.googleapis.com/auth/drive'] })
}
const drive = createDrive({ version: 'v3', auth: authClient() })

// Every table/column that can hold a media reference: [table, pathColumn, mimeColumn, kind, ownerColumn]
const TARGETS = [
  ['memories', 'file_path', 'file_mime', 'memory', 'author_id'],
  ['profiles', 'avatar_path', 'avatar_mime', 'avatar', 'id'],
  ['messages', 'media_path', 'media_mime', 'chat', 'author_id'],
]

const extOf = (path, mime) => (path.includes('.') ? path.split('.').pop() : mime?.split('/')[1] || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)

let moved = 0, failed = 0, skipped = 0
const migratedSources = []

for (const [table, pathCol, mimeCol, kind, ownerCol] of TARGETS) {
  const { data: rows, error } = await supabase.from(table).select(`id,${pathCol},${mimeCol},${ownerCol}`).not(pathCol, 'is', null).like(pathCol, '%/%')
  if (error) {
    if (/does not exist|schema cache|column/i.test(error.message)) { console.log(`- ${table}.${pathCol}: not in this database, skipped (${error.message})`); continue }
    console.error(`${table}: ${error.message}`); process.exit(1)
  }
  console.log(`\n${table}.${pathCol}: ${rows.length} file(s) still in Supabase Storage`)

  for (const row of rows) {
    const path = row[pathCol]
    if (DRIVE_ID.test(path)) { skipped++; continue }
    const mime = row[mimeCol] || 'application/octet-stream'
    if (!APPLY) { console.log(`  would move ${path} (${mime})`); continue }
    try {
      const { data: blob, error: dlError } = await supabase.storage.from(BUCKET).download(path)
      if (dlError || !blob) throw new Error(dlError?.message ?? 'download failed')
      const body = (await import('node:stream')).Readable.fromWeb(blob.stream())
      const owner = row[ownerCol] ?? 'unknown'
      const { data } = await drive.files.create({
        requestBody: { name: `${kind}-${owner}-${crypto.randomUUID()}.${extOf(path, mime)}`, parents: [folderId], mimeType: mime, appProperties: { app: 'circle', kind, owner: String(owner) } },
        media: { mimeType: mime, body },
        fields: 'id',
        supportsAllDrives: true,
      })
      if (!data.id) throw new Error('Drive returned no file ID')
      const { error: upError } = await supabase.from(table).update({ [pathCol]: data.id }).eq('id', row.id).eq(pathCol, path)
      if (upError) {
        await drive.files.delete({ fileId: data.id, supportsAllDrives: true }).catch(() => {})
        throw new Error(`database update failed: ${upError.message}`)
      }
      migratedSources.push(path)
      moved++
      console.log(`  moved ${path} -> ${data.id}`)
    } catch (e) {
      failed++
      console.error(`  FAILED ${path}: ${e.message}`)
    }
  }
}

console.log(`\n${APPLY ? 'Moved' : 'Would move'}: ${APPLY ? moved : 'see list above'}   Failed: ${failed}   Already on Drive: ${skipped}`)

if (APPLY && DELETE_SOURCE) {
  if (failed) {
    console.log('Some files failed, so the Supabase copies are being kept. Fix the errors and run again.')
  } else {
    for (let i = 0; i < migratedSources.length; i += 100) {
      const { error } = await supabase.storage.from(BUCKET).remove(migratedSources.slice(i, i + 100))
      if (error) console.error('Could not delete some Supabase files:', error.message)
    }
    const { error: emptyError } = await supabase.storage.emptyBucket(BUCKET)
    const { error: rmError } = emptyError ? { error: emptyError } : await supabase.storage.deleteBucket(BUCKET)
    console.log(rmError ? `Left the "${BUCKET}" bucket in place: ${rmError.message}` : `Deleted the "${BUCKET}" bucket. Supabase no longer holds any media.`)
  }
} else if (APPLY) {
  console.log('The Supabase copies were kept. Check the site, then run again with --apply --delete-source to remove them.')
}
if (failed) process.exitCode = 1
