# Deploying Circle to GitHub + Vercel (with Supabase)

Circle is a Next.js app. **Supabase** holds the database and logins (posts, albums, chat, members); **Google Drive** holds the photo, video and voice files; **Vercel** runs the website; **GitHub** is the bridge between your files and Vercel. You need free accounts on all four.

Estimated time: 45–60 minutes the first time.

---

## Step 0 — Rotate your keys (do this first)

The `.env.example` files you sent contained **real credentials**: the Supabase keys (including the secret one that bypasses all database security), a **Google service-account private key**, and a **Google OAuth client secret**. I replaced them all with placeholders, but if those files were ever uploaded to GitHub (even a private repo) or shared with anyone, treat every one of them as leaked:

1. Supabase dashboard → your project → **Project Settings → API Keys**.
2. Create a **new secret key**, then delete (revoke) the old one. If you also use the legacy anon/service_role keys, disable them there too.
3. Google Cloud console → **IAM & Admin → Service Accounts →** your service account → **Keys**: delete the old key and create a new JSON key (Step 4 uses it). If you use OAuth: **APIs & Services → Credentials →** your OAuth client → reset/replace the client secret.
4. Keep the new keys somewhere private (password manager). You'll paste them into Vercel in Step 5. **Never** put real keys in a file that goes to GitHub, and never commit the downloaded Google `.json` key file.

---

## Step 1 — Which files to upload to GitHub

Unzip the project. Inside is a folder called `CircleFriendsWebsite-main`. **Upload the contents of that folder** so that `package.json` sits at the top level of your GitHub repository (not inside an extra sub-folder).

### Upload these

| Item | Notes |
| --- | --- |
| `src/` (whole folder) | All the app code, including the new `upload-api` route |
| `public/` | Favicon |
| `supabase/` | The SQL migrations you'll run in Step 3 |
| `scripts/` | `create-admin.mjs`, `google-drive-token.mjs` |
| `package.json` and `package-lock.json` | **Both are required.** The lock file makes Vercel install the exact tested versions |
| `next.config.ts`, `tsconfig.json`, `postcss.config.mjs`, `figma-image-loader.ts` | Build configuration |
| `.gitignore` | Hidden file, see tip below |
| `.env.example` | Hidden file. Safe: it only has placeholders now |
| `README.md`, `AGENTS.md`, `CLAUDE.md`, `DEPLOY-TO-VERCEL.md` | Docs (optional but harmless) |
| `.figma/` | Optional. Only Figma Make uses it; the site no longer needs it |

### Do NOT upload these

| Item | Why |
| --- | --- |
| `node_modules/` | Huge; Vercel installs it itself |
| `.next/` | Build output; Vercel creates it |
| `.env`, `.env.local` or any file with real keys | Secrets. Keys go into Vercel's settings instead |
| The Google service-account `.json` key file | A password to your Drive folder |
| `next-env.d.ts` | Auto-generated (already in `.gitignore`) |
| The `.zip` file itself | Not needed |
| `.gitattributes` | I deleted it. It turned on Git LFS for images/videos, which can break Vercel builds |

> **Tip — hidden files:** `.gitignore`, `.env.example` and `.figma` start with a dot, so Windows/macOS hide them. On Windows: File Explorer → View → Show → *Hidden items*. On macOS: press `Cmd + Shift + .` in Finder.

### Option A — Easiest: upload in the browser

1. github.com → **+** (top right) → **New repository**. Name it (e.g. `circle-friends`), choose **Private**, leave "Add a README" **unchecked**, click **Create repository**.
2. Click **uploading an existing file**.
3. Open the unzipped folder, select everything inside it (including hidden files, but **not** `node_modules`/`.next` if they exist), and drag it into the browser window.
4. Wait for the upload to finish, then click **Commit changes**.

Browser upload is limited to 100 files at a time. This project has well under that. After committing, open the repo page and check that you can see `package.json`, `src`, and `.gitignore` at the top level.

### Option B — Git command line (or GitHub Desktop)

From inside the project folder:

```bash
git init
git add .
git status          # check: no .env.local, no node_modules
git commit -m "Circle website"
git branch -M main
git remote add origin https://github.com/<your-username>/circle-friends.git
git push -u origin main
```

`.gitignore` already keeps `node_modules`, `.next` and `.env*` (except `.env.example`) out of the commit.

---

## Step 2 — Create the Supabase project

1. supabase.com → **New project**. Pick a strong database password and save it.
2. **Region:** choose the one closest to your friends (for the Philippines, *Southeast Asia (Singapore)*). You'll match Vercel's region to it in Step 4.
3. Wait for the project to finish provisioning.

## Step 3 — Create the database tables and photo storage

1. In Supabase: **SQL Editor → New query**.
2. Open each file in `supabase/migrations/` **in this order**, paste the whole file into the editor and click **Run**. Wait for "Success" before the next one:
   1. `20260101000000_init_circle.sql`
   2. `20260102000000_albums.sql`
   3. `20260103000000_memory_description_optional.sql`
   4. `20260104000000_events.sql`
   5. `20260105000000_group_chat.sql`
   6. `20260106000000_unlimited_memories_feed.sql` (two indexes; only makes the photo feed faster, safe to run any time)
3. Supabase **Storage is not used**: photos, videos and voice notes all live in Google Drive (Step 4), so no bucket is needed.
4. Get your keys from **Project Settings → API** (URL) and **API Keys**:
   - Project URL → `NEXT_PUBLIC_SUPABASE_URL`
   - **Publishable** key (or legacy `anon` key) → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - **Secret** key (or legacy `service_role` key) → `SUPABASE_SERVICE_ROLE_KEY`

## Step 4 — Set up Google Drive storage

All photos, videos, chat photos, voice notes and profile pictures are stored in **one Drive folder**. The website is the only thing that can read or write it; files are never made public, and members see them through the site after signing in.

**A. Google Cloud project and API**
1. console.cloud.google.com → pick (or create) a project.
2. **APIs & Services → Library →** search **Google Drive API → Enable**.

**B. Choose how the website signs in to Google — this decides where the folder can live**

| Your Drive | Use | Why |
| --- | --- | --- |
| **Google Workspace** (a work/school account that can create a **Shared Drive**) | **Service account** (what you asked for) | A service account has **no storage of its own**, so it can only save files into a Shared Drive. |
| **Personal Gmail / normal "My Drive"** | **OAuth** (sign in once as yourself) | Uploads from a service account into a normal My Drive folder fail with *"Service Accounts do not have storage quota"*. |

**B1. Service account + Shared Drive**
1. **IAM & Admin → Service Accounts → Create service account** (any name) → Done.
2. Open it → **Keys → Add key → Create new key → JSON**. A `.json` file downloads. Keep it private.
3. In Google Drive create a **Shared Drive**, then a folder inside it. **Manage members →** add the service account's email (`…@…iam.gserviceaccount.com`) as **Content manager**.
4. Folder ID = the last part of the folder's address: `https://drive.google.com/drive/folders/<THIS-PART>`.
5. Turn the key file into one line of text for Vercel: macOS/Linux `base64 -w0 key.json`; Windows PowerShell `[Convert]::ToBase64String([IO.File]::ReadAllBytes("key.json"))`. That text is your `GOOGLE_SERVICE_ACCOUNT_JSON`.

**B2. OAuth (personal Gmail)**
1. **APIs & Services → OAuth consent screen** (Google Auth platform): set it up as *External*, add yourself as a test user, then **Publish app** (*In production*). If you skip this, the login expires after 7 days.
2. **Credentials → Create credentials → OAuth client ID → Desktop app.** Copy the client ID and secret.
3. Create a folder in your My Drive and copy its ID (as above).
4. On your computer (needs Node.js 20.9+): copy `.env.example` to `.env.local`, fill in `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET`, run `npm install`, then `npm run drive-token`. Open the printed link, sign in with the account that owns the folder, and copy the printed `GOOGLE_OAUTH_REFRESH_TOKEN=…` line.

## Step 5 — Deploy on Vercel

1. vercel.com → sign up with **Continue with GitHub**.
2. **Add New… → Project** → find your `circle-friends` repo → **Import** (grant access to the repo if asked).
3. Vercel detects **Next.js** automatically. Leave Build/Output settings as they are. If your `package.json` is not at the repo's top level, set **Root Directory** to the folder that contains it.
4. Open **Environment Variables** and add these (leave all environments ticked):

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | your publishable / anon key |
   | `SUPABASE_SERVICE_ROLE_KEY` | your secret / service-role key |
   | `GOOGLE_DRIVE_FOLDER_ID` | the folder ID from Step 4 |
   | `GOOGLE_SERVICE_ACCOUNT_JSON` | the base64 text from Step 4 (service-account mode) |

   Using OAuth (personal Gmail) instead? Add `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` and `GOOGLE_OAUTH_REFRESH_TOKEN` and skip `GOOGLE_SERVICE_ACCOUNT_JSON`.

   Optional: `NEXT_PUBLIC_SITE_URL` = `https://your-custom-domain.com` (only if you add a custom domain; the `*.vercel.app` address is detected automatically).
5. Click **Deploy** and wait ~2 minutes.
6. **Match regions (recommended):** Project → **Settings → Functions → Function Region**, choose the region nearest your Supabase project (e.g. Singapore `sin1`), then **Deployments → ⋯ → Redeploy**. This makes the site noticeably faster.

> Environment variables are only read at build time. If you add or change one later, you must **Redeploy** for it to take effect.

## Step 6 — Create your admin account

Admins can't sign up from the website. Use either method:

**Method 1 — no terminal (easiest)**
1. Open `https://<your-site>.vercel.app/login`, choose **Member → Join**, and register with your email, a password (8+ characters) and a profile photo **under 4 MB**.
2. In Supabase **SQL Editor**, run (with your own email):
   ```sql
   update public.profiles set role = 'admin', status = 'approved' where email = 'you@example.com';
   ```
3. On `/login` choose the **Admin** tab and sign in. Approve your friends' sign-ups from `/admin`.

**Method 2 — script (needs Node.js 20.9+ on your computer)**
1. Copy `.env.example` to `.env.local` and fill in your real keys (this file is git-ignored, so it won't be uploaded).
2. Run `npm install`, then `npm run create-admin -- you@example.com "a-strong-password" "Your Name"`.

## Step 7 — Test it

- [ ] `/login` loads and you can sign in as admin.
- [ ] Upload a photo **and** a video bigger than 5 MB under *Memories* (this tests the large-file upload to Google Drive; there is no size limit), then play the video back.
- [ ] Post a photo and a voice note in the group chat.
- [ ] Register a second test account, approve it in `/admin`, sign in with it.
- [ ] Open the Drive folder: the uploaded files should appear there.
- [ ] Send the link to a friend and ask them to sign up.

---

## What was fixed for Vercel

| Problem | Fix |
| --- | --- |
| Vercel rejects any request body over **4.5 MB**, but the app accepts videos of any size and 15 MB chat photos. Big uploads would fail with a 413 error. | Files over 3.5 MB are sent to Google Drive **in 3 MiB chunks** (`/upload-api` and `/upload-api/chunk`). The server still checks the file's owner, type and size before using it. Small files use the normal path. |
| Photos/videos were stored in Supabase Storage. | Merged the Google Drive storage changes: new files go to your Drive folder; the Drive file ID is stored in the existing database columns; old files still load from Supabase. Added the missing `@googleapis/drive` dependency to `package.json`. |
| Real Supabase **and Google** credentials in `.env.example` (committed to GitHub). | Replaced with placeholders. Rotate every key (Step 0). |
| Sign-up photo limit was 5 MB (above Vercel's cap); voice-note limit was 8 MB. | Lowered to 4 MB each. |
| `next.config.ts` forced the site URL to `localhost:3000` in production (wrong link previews) and carried Figma-only settings. | Uses Vercel's production domain automatically; Figma-only settings removed. |
| The build depended on `.figma/make/site.json`. | A copy now lives in `src/lib/site.json`, so the site builds even without the `.figma` folder. |
| `.gitattributes` enabled Git LFS for images/videos/zips. | Deleted. |

## Troubleshooting

- **Build fails on Vercel:** open the deployment → *Build Logs* and read the first red error. Missing `package-lock.json` or `package.json` not at the repo's top level are the usual causes.
- **"Missing environment variable …" on the site:** a variable is missing or misspelled in Vercel → add it → **Redeploy**.
- **"Supabase rejected the keys":** you pasted the wrong key into the wrong field, or an old (revoked) key. Check Step 3.4.
- **"database tables are missing":** a migration wasn't run (Step 3). Run them in order.
- **"Service Accounts do not have storage quota" / upload refused:** your folder is in a normal My Drive. Move it into a Shared Drive (B1) or switch to OAuth (B2).
- **"Google Drive denied access" / folder not found:** the folder isn't shared with the service account's email (Editor / Content manager), or `GOOGLE_DRIVE_FOLDER_ID` is wrong.
- **"Drive API has not been used":** enable the Google Drive API (Step 4A), wait a minute, retry.
- **"Google rejected the service account credentials":** `GOOGLE_SERVICE_ACCOUNT_JSON` is not the full base64 text of the key file. Redo B1 step 5 and **Redeploy**.
- **OAuth worked for a week, then stopped:** the consent screen was still in *Testing*. Publish it, run `npm run drive-token` again, update `GOOGLE_OAUTH_REFRESH_TOKEN`, redeploy.
- **Large video upload fails right away:** there is no app size limit on videos, so check that the Drive folder is writable and your Google account still has free Drive space (see the errors above).
- **Registered but can't sign in:** new members stay *pending* until an admin approves them in `/admin`.
- **Preview deployments ask for a Vercel login:** that's Vercel's Deployment Protection. Your main (production) URL is public; share that one.
- **Videos stream through the website:** every photo/video view passes through Vercel (Drive files are private), which counts toward Vercel's free bandwidth (about 100 GB/month on Hobby). Fine for a small friend group.
- **Free (Hobby) plan limits:** the chat refreshes every ~2–6 seconds while open, which counts as many function calls. A handful of friends is fine; if you ever hit Vercel usage limits, upgrade or ask for a longer refresh interval (`src/app/(frontend)/_chat/use-chat.ts`).

## Moving old files out of Supabase (only if you uploaded anything before the Drive move)

Run this once on your computer, with `.env.local` filled in (Supabase keys + the same `GOOGLE_*` variables as Vercel):

1. `npm install`
2. `npm run migrate-media` — dry run, lists what would move, changes nothing.
3. `npm run migrate-media -- --apply` — copies each file to Drive and updates the database row. Safe to re-run.
4. Open the site and check old photos, videos and avatars load.
5. `npm run migrate-media -- --apply --delete-source` — deletes the Supabase copies and the empty `media` bucket (this also removes any unreferenced leftovers in that bucket).

Deploy the new code **after** step 3, otherwise old photos show as missing until the move is done.
