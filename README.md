# Circle

> **Deploying?** See [DEPLOY-TO-VERCEL.md](./DEPLOY-TO-VERCEL.md) for the GitHub + Supabase + Vercel steps.

A private friends-only site (memories, group chat, birthdays) running on **Next.js + Supabase**.

| URL | Who | What |
| --- | --- | --- |
| `/login` | everyone | Landing page. **Member** tab: sign in or request to join. **Admin** tab: admin sign in. |
| `/` | approved members | The Circle app. Guests are sent to `/login`. |
| `/admin` | admins | Approve/decline/remove members, review proposed events, delete memories and messages. |

New sign-ups start as **pending** and can't sign in until an admin approves them in `/admin`.

## Run it locally (Windows, macOS, Linux)

You need:
- [Node.js 20.9 or newer](https://nodejs.org) (includes `npm`)
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) running (only for the local Supabase; skip it if you use a hosted project, see below)

Commands below work in PowerShell, Command Prompt or a Unix shell.

```powershell
npm install

# 1. Start local Supabase (Postgres, Auth, Storage). The first run downloads
#    images and applies supabase/migrations/*.sql automatically.
npm run db:start
#    It prints "API URL", "anon key" and "service_role key".

# 2. Configure env
copy .env.example .env.local        # macOS/Linux: cp .env.example .env.local
#    Edit .env.local:
#    NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
#    NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key>
#    SUPABASE_SERVICE_ROLE_KEY=<service_role key>

# 3. Create your admin account
npm run create-admin -- you@example.com "a-strong-password" "Your Name"

# 4. Go
npm run dev                         # http://localhost:3000/login
```

### Opening the dev server from another device (phone, tablet, second PC)

`npm run dev` already listens on every network interface (`next dev -H 0.0.0.0`) and `next.config.ts` allows the
usual private LAN ranges (`192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`, `*.local`, Tailscale). On the other device,
open `http://<this-computer's-LAN-IP>:3000/login` (find it with `ipconfig` on Windows or `ifconfig`/`ip a` elsewhere).

- Both devices must be on the same network, and your OS firewall must allow Node.js on **private** networks
  (Windows asks the first time; choose "Private networks").
- Using a computer name without dots (e.g. `DESKTOP-ABC`) or a tunnel host? Add it, then restart `npm run dev`:
  `ALLOWED_DEV_ORIGINS=DESKTOP-ABC,*.ngrok-free.app npm run dev` (PowerShell: `$env:ALLOWED_DEV_ORIGINS="DESKTOP-ABC"; npm run dev`).
- Keep `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321` as is: only the server talks to Supabase; the browser
  never does, and photos are served through `/circle-media`.

### Google Drive storage

Photos, videos, chat photos, voice notes and avatars are stored in one Google Drive folder using a service account;
posts, albums, chat and everything else stay in Supabase. The `file_path` / `avatar_path` / `media_path` columns now hold the
Drive file ID (older rows still holding a Supabase path need the one-time `npm run migrate-media`, see below).

1. `npm install @googleapis/drive`
2. In Google Cloud, enable the **Google Drive API** for the service account's project.
3. Share the Drive folder with the service account email (Editor, or *Content manager* on a Shared Drive).
4. Set `GOOGLE_DRIVE_FOLDER_ID`, `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `GOOGLE_PRIVATE_KEY` in `.env.local` (see `.env.example`), then restart `npm run dev`.

**Which login to use:** service accounts have no Drive storage of their own, so Google rejects their uploads into a normal *My Drive*
folder with `storageQuotaExceeded`. Pick one:

- **Option A, personal Gmail (works with a normal folder):** files are owned by your Google account and use its storage.
  1. Google Cloud console -> *APIs & Services* -> *OAuth consent screen*: set it up, add yourself as a test user, then **Publish app** ("In production"); otherwise the token dies after 7 days. Unverified-app warnings are fine for personal use.
  2. *Credentials* -> *Create credentials* -> *OAuth client ID* -> type **Desktop app**.
  3. Put its ID/secret in `.env.local` as `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET`, run `npm run drive-token`, sign in with the account that owns the folder, and paste the printed `GOOGLE_OAUTH_REFRESH_TOKEN`.
  4. Restart `npm run dev`. If any `GOOGLE_OAUTH_*` variable is set, this mode is used instead of the service account.
- **Option B, Google Workspace:** put the folder in a **Shared Drive**, add the service account as *Content manager*, and use the `GOOGLE_SERVICE_ACCOUNT_*` variables.

**Hosting (Vercel):** Vercel caps request bodies at about 4.5 MB, so files over 3.5 MB are uploaded in 3 MiB chunks via `/upload-api` and `/upload-api/chunk`. Downloads/videos are streamed through `/circle-media`.

### Unlimited memories

The memories feed has **no size limit** and older memories are **never deleted automatically**. The feed loads newest-first, 48 at a time
(infinite scroll, with a "Load more memories" button as a fallback), and search / the Photos & Videos tabs are applied by the server across
everything. Photos are only ever deleted by the person who shared them (or the admin). Run
`supabase/migrations/20260106000000_unlimited_memories_feed.sql` once on an existing database; it only adds two indexes.

### Albums

Albums (Memories -> **Albums** tab -> **New album**) need `supabase/migrations/20260102000000_albums.sql`.
Fresh setups get it from `npm run db:reset`; on an existing local or hosted database, run that one file in the SQL Editor.
Anyone approved can create an album and add memories to any album; only the album's creator (or an admin) can remove
memories from it or delete it.

### Calendar events and approvals

The **Calendar** shows every member's birthday plus shared events, with a selected-day panel and an
"Upcoming & happening" list (title, date/time, notes, creator). Needs `supabase/migrations/20260104000000_events.sql`
(fresh setups get it from `npm run db:reset`; on an existing database run that one file in the SQL Editor).

- Any approved member can **Propose event** (title, date, optional time, category, notes). It is saved as **Pending approval**:
  only its author and the admin can see it, and it is drawn with a dashed amber badge.
- The admin sees a **Pending approvals** panel on the Calendar (plus a badge on the Calendar nav item and in `/admin` -> **Events**)
  and can **Approve** (it appears on everyone's calendar immediately) or **Decline** (the author sees it as *Declined* and can dismiss it).
- Events the admin adds themselves are published straight away.
- The author or the admin can remove an event; a member can have at most 10 events pending at once.

### Group chat (Messenger-style)

Needs `supabase/migrations/20260105000000_group_chat.sql` (fresh setups get it from `npm run db:reset`; on an existing database run that
one file in the SQL Editor — it is safe to run twice). Until it is applied the chat shows a "needs a database update" message.

- **Navigation**: the chat has its own header with a back button, quick links to Home / Memories / Calendar / Members, an "active now"
  avatar stack (people seen in the last 2 minutes, with a one-tap @mention), and a **Pins & polls** tray. The browser Back button
  returns from the chat to the previous view (`#group-chat`, `#memories`, …). Opening the chat lands on the first unread message;
  floating pills jump to new messages, your @mentions, or the latest message. Wide screens show people, pins and polls beside the chat.
- **Replies & mentions**: reply from the hover toolbar, the ⋯ menu or by swiping a message on touch screens; a quote shows above the
  composer and in the bubble, and tapping either jumps to (and highlights) the original, loading older history if needed.
  Type `@` for a member autocomplete (↑/↓, Enter/Tab, Esc) or `@everyone`. Mentions are re-derived on the server from the text.
  Mentioned messages are highlighted, counted on the nav badge and bell, and shown as a toast when you are elsewhere.
- **Edit & unsend**: the sender can edit text messages and photo captions inline (shows "Edited") and unsend any of their messages
  (content, photo/voice file, poll and reactions are wiped; a "Message unsent" placeholder stays so replies still make sense).
- **Photos, voice, polls**: `+` attaches a photo (also paste or drag-and-drop; tap a photo for the full-screen viewer with ‹ › and download),
  the mic records a voice note (up to 3 min, live waveform, play/pause, tap-to-seek, 1×/1.5×/2×), and `+ → Poll` creates a poll
  (2–8 options, single or multiple choice) with live results; the author can end/reopen it.
- **Reactions**: react with several different emojis per message (quick bar of 6 + a picker). Chips show live counts and are highlighted
  when you reacted; tap a chip to toggle. Double-click/tap a bubble for ❤️.
- **Persistence & sync**: everything lives in Postgres (`messages`, `reactions`, `polls`, `poll_options`, `poll_votes`; photos and voice notes
  in the private Google Drive folder) and is served by `/chat-api`. The browser polls it every ~2 s while the chat is open (6 s elsewhere, 20 s in a
  background tab, instantly on focus), so edits, unsends, replies, reactions, votes, pins and typing reach everyone within a couple of seconds.
  The browser still never talks to Supabase directly (see Security notes).

Other commands: `npm run db:stop`, `npm run db:reset` (wipes local data; re-run step 3 afterwards),
`npm run build` then `npm start` for a production build. To use another port: `npx next dev -p 4000`.

### Using a hosted Supabase project instead (no Docker)

1. Create a project at supabase.com.
2. Open the dashboard's **SQL Editor** and run `supabase/migrations/20260101000000_init_circle.sql`.
3. Put the project URL, anon key and service-role key (Project Settings -> API) in `.env.local`, then do steps 3 and 4 above.

## Creating an admin account

Admins can't sign up from the website (that would let anyone become one). Create one from the project folder:

```powershell
npm run create-admin -- you@example.com "a-strong-password" "Your Name"
```

Then open `/login`, choose the **Admin** tab and sign in. The same command promotes an existing member
(use their email) and resets the password. It needs `.env.local` filled in and Supabase running.

No terminal? In the Supabase **SQL Editor** (or Studio at http://127.0.0.1:54323 when local), after the person has
registered, run:

```sql
update public.profiles set role = 'admin', status = 'approved' where email = 'you@example.com';
```

## Troubleshooting

- **"Missing environment variable ..."**: `.env.local` is missing or incomplete. Edit it, then **restart** `npm run dev`
  (Next only reads it at startup).
- **"Can't reach Supabase"**: run `npm run db:start` (Docker Desktop must be running) and check the URL in `.env.local`.
- **"database tables are missing"**: apply the migration (`npm run db:reset` locally, or paste the SQL file into the SQL Editor).
- **Registered but can't sign in**: new members stay pending until an admin approves them in `/admin`.

## Security notes

- Passwords and sessions are handled by Supabase Auth (httpOnly cookies via `@supabase/ssr`); nothing is hand-rolled.
- All tables have Row Level Security enabled with **no policies**, and `anon`/`authenticated` have no grants, so the
  browser can't query them. The server routes use the service-role key and check the session, approval status and admin
  role on every request.
- Photos/videos live in a **private** Google Drive folder (owned by the service account / your Google account) and are only served via `/circle-media/...`, which requires an approved session and streams the file through the server. Files over 3.5 MB are uploaded to Drive in 3 MiB chunks through `/upload-api` (Vercel functions reject request bodies over ~4.5 MB); `circle-api`/`chat-api` then verify the Drive file's owner, type and size before using it. Supabase Storage is not used. If you have files from before the Drive move, copy them over once with `npm run migrate-media` (dry run), then `npm run migrate-media -- --apply` (add `--delete-source` to remove the Supabase copies and bucket afterwards). Photos and videos have no app-level size limit (Drive allows up to 5 TB per file).
- `SUPABASE_SERVICE_ROLE_KEY` must stay server-side. Never prefix it with `NEXT_PUBLIC_`.
