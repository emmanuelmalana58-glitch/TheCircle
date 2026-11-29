# Circle (Next.js + Supabase + Tailwind v4)

Private friends-only site: members share memories (photos/videos), chat, and see birthdays.
Backend is **Supabase** (Auth + Postgres + Storage). Payload CMS has been removed.

- `supabase/migrations/*.sql` - schema (profiles, memories, messages, reactions, albums + album_memories, events, polls + poll_options + poll_votes), RLS lockdown.
- Calendar events live in `events` (`status`: pending / approved / rejected). Members insert as `pending`; only the admin can approve/reject (`circle-api` actions `create_event`, `review_event`, `delete_event`; `admin-api` `reviewEvent`, `removeEvent`). Birthdays are derived from `profiles`, not stored.
- `src/lib/supabase/` - `admin.ts` (service role, server only), `server.ts` (cookie auth client), `env.ts`.
- `src/lib/session.ts` - `getProfile / getMember / getAdmin`. Every API route authorises through these.
- `src/app/(frontend)/login` - landing page (member + admin portals, join request).
- `src/app/(frontend)/page.tsx` + `circle.tsx` - member app (guests are redirected to /login).
- `src/app/(frontend)/admin` - admin dashboard (approve/decline/remove members, moderate content).
- Media files (photos, videos, chat photos, voice notes, avatars) live in a Google Drive folder via a service account: `src/lib/google-drive.ts` (googleapis client, server only) and `src/lib/media-storage.ts` (`storeMedia`, `removeMedia`, `serveMedia`; every route uses these, never `supabase.storage`). DB columns `file_path`/`avatar_path`/`media_path` hold the Drive file ID; Supabase Storage is not used at all (no bucket). Rows from before the move that still hold a `/` path must be copied to Drive once with `npm run migrate-media` (dry run) / `-- --apply` / `-- --apply --delete-source`. Memories (photos AND videos) have no app-level size limit, only Drive's 5 TB; avatars are capped at 30 MB and chat photos at 15 MB. Env: `GOOGLE_DRIVE_FOLDER_ID` plus either `GOOGLE_OAUTH_CLIENT_ID/SECRET/REFRESH_TOKEN` (personal account; get the token with `npm run drive-token`) or `GOOGLE_SERVICE_ACCOUNT_EMAIL`/`GOOGLE_PRIVATE_KEY` (Shared Drive only).
- API routes: `auth-api`, `circle-api`, `admin-api`, `chat-api`, `circle-media/[...path]` (session check, then streams from Drive with Range support).
- Group chat: `chat-api` (GET = messages/reactions/polls/pins/presence snapshot, `?before=` pages older; POST actions `send`, `create_poll`, `edit`,
  `unsend`, `react`, `pin`, `vote`, `close_poll`, `typing`). Messages have `kind` (text/image/voice/poll), `unsent_at` tombstones, `mentions` (derived server-side by
  `parseMentions` in `src/lib/chat-shared.ts`), `client_id` (idempotent retries). Reactions are one row per (author, message, emoji). Schema: `20260105000000_group_chat.sql`.
  UI lives in `src/app/(frontend)/_chat/` (`use-chat.ts` state + polling, `group-chat.tsx`, `message-row.tsx`, `composer.tsx`, `voice.tsx`, `poll.tsx`, `mention-textarea.tsx`, `chat-preview.tsx`);
  shared UI primitives (Icon, Avatar, Modal, Lightbox) are in `ui.tsx`, shared types in `circle-types.ts`.
- **Memories are unlimited and never auto-deleted.** Do not add `.limit(<n>)` caps, retention/pruning, "keep the newest N", or cron/trigger cleanup for `memories` or their Drive files.
  The feed is paged, not truncated: `circle-api` `GET ?memories=1` (48 per page, keyset cursor `created_at|id`, server-side `q` / `type` / `album` filters), consumed by `_memories/use-memory-feed.ts`
  (merges the newest page on each poll, keeps older pages loaded) + `_memories/load-more.tsx` (infinite scroll). The plain `GET /circle-api` poll is a small shell (members, albums with count + cover, events) and must NOT include every memory.
  Admin lists page the same way (`admin-api` `?memoriesBefore=`). Only the uploader/admin can delete a memory, by hand.
- Tables have RLS enabled with no policies: all data access is server-side with the service-role key.
  Never expose `SUPABASE_SERVICE_ROLE_KEY` to the browser.
- Admin accounts are created with `npm run create-admin -- <email> <password> [name]`.
