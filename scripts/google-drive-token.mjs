// One-time helper: signs you in to Google and prints a refresh token for the Drive helper.
//   1. Google Cloud console -> APIs & Services -> Credentials -> Create credentials -> OAuth client ID -> "Desktop app"
//   2. Put its id/secret in .env.local as GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET
//   3. npm run drive-token   (sign in with the Google account that owns the Drive folder)
import http from 'node:http'

const id = process.env.GOOGLE_OAUTH_CLIENT_ID
const secret = process.env.GOOGLE_OAUTH_CLIENT_SECRET
if (!id || !secret) {
  console.error('Set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in .env.local first.')
  process.exit(1)
}

const PORT = 53682
const redirect = `http://127.0.0.1:${PORT}/oauth2callback`
const state = crypto.randomUUID()
const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: id, redirect_uri: redirect, response_type: 'code', scope: 'https://www.googleapis.com/auth/drive',
  access_type: 'offline', prompt: 'consent', state,
})

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, redirect)
  if (u.pathname !== '/oauth2callback') { res.writeHead(404).end(); return }
  const finish = (code, text) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }).end(text); server.close() }
  if (u.searchParams.get('state') !== state) return finish(400, 'State mismatch. Run the command again.')
  const code = u.searchParams.get('code')
  if (!code) return finish(400, `Google returned: ${u.searchParams.get('error') ?? 'no code'}`)
  try {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: redirect, grant_type: 'authorization_code' }),
    })
    const json = await r.json()
    if (!json.refresh_token) throw new Error(json.error_description || json.error || 'No refresh token returned. Remove the app at myaccount.google.com/permissions and retry.')
    finish(200, 'Done. You can close this tab and go back to the terminal.')
    console.log('\nAdd this line to .env.local (and your host\'s environment variables), then restart "npm run dev":\n')
    console.log(`GOOGLE_OAUTH_REFRESH_TOKEN=${json.refresh_token}\n`)
  } catch (e) {
    finish(500, 'Could not get a token: ' + e.message)
    console.error('Could not get a token:', e.message)
  }
})
server.listen(PORT, '127.0.0.1', () => console.log('Open this URL in your browser and sign in with the Google account that owns the Drive folder:\n\n' + url + '\n'))
