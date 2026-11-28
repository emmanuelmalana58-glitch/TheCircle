-- Circle: Messenger-style group chat.
--
-- Adds to `messages`: message kinds (text / image / voice / poll), edits, "unsent" tombstones,
-- @mentions (+ @everyone), pinning, photo + voice-note metadata and an idempotency key.
-- Reactions become multi-emoji (one row per person + message + emoji).
-- Adds polls, poll options and poll votes, plus a `last_seen_at` presence column on profiles.
--
-- Same security model as every other table: RLS enabled with NO policies and no grants for
-- anon/authenticated, so only the Next.js server routes (service role) can touch them.
-- Idempotent: safe to run more than once. On an existing database run it in the SQL Editor
-- (or `npm run db:reset` locally, which replays every migration).

-- ---------------------------------------------------------------- messages
alter table public.messages drop constraint if exists messages_text_check;

alter table public.messages
  add column if not exists kind              text not null default 'text',
  add column if not exists edited_at         timestamptz,
  add column if not exists unsent_at         timestamptz,
  add column if not exists updated_at        timestamptz not null default now(),
  add column if not exists mentions          uuid[] not null default '{}',
  add column if not exists mention_everyone  boolean not null default false,
  add column if not exists media_path        text,
  add column if not exists media_mime        text,
  add column if not exists media_duration_ms integer,
  add column if not exists media_width       integer,
  add column if not exists media_height      integer,
  add column if not exists waveform          smallint[],
  add column if not exists pinned_at         timestamptz,
  add column if not exists pinned_by         uuid references public.profiles (id) on delete set null,
  add column if not exists client_id         uuid;

alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add  constraint messages_kind_check check (kind in ('text', 'image', 'voice', 'poll'));

-- Text may be empty for photos / voice notes / polls and for unsent messages (their content is wiped).
alter table public.messages drop constraint if exists messages_text_len_check;
alter table public.messages add  constraint messages_text_len_check check (char_length(text) <= 2000);

alter table public.messages drop constraint if exists messages_content_check;
alter table public.messages add  constraint messages_content_check
  check (kind <> 'text' or unsent_at is not null or char_length(text) >= 1);

-- Lets a client safely retry a send: the same (author, client_id) can only be stored once.
create unique index if not exists messages_client_id_key on public.messages (author_id, client_id) where client_id is not null;
create index if not exists messages_pinned_idx on public.messages (pinned_at desc) where pinned_at is not null;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists messages_touch_updated_at on public.messages;
create trigger messages_touch_updated_at
  before update on public.messages
  for each row execute function public.touch_updated_at();

-- --------------------------------------------------------------- reactions
-- A person can react to one message with several different emojis (a row per emoji).
alter table public.reactions add column if not exists emoji text;

alter table public.reactions drop constraint if exists reactions_author_id_message_id_key;
alter table public.reactions drop constraint if exists reactions_kind_check;
alter table public.reactions add  constraint reactions_kind_check check (kind in ('love', 'laugh', 'celebrate', 'emoji'));

update public.reactions set emoji = '❤️', kind = 'emoji' where message_id is not null and emoji is null;

alter table public.reactions drop constraint if exists reactions_emoji_check;
alter table public.reactions add  constraint reactions_emoji_check
  check ((message_id is null and emoji is null) or (message_id is not null and char_length(emoji) between 1 and 16));

create unique index if not exists reactions_message_emoji_key on public.reactions (author_id, message_id, emoji) where message_id is not null;
create index if not exists reactions_message_idx on public.reactions (message_id) where message_id is not null;

-- ------------------------------------------------------------------- polls
create table if not exists public.polls (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid not null unique references public.messages (id) on delete cascade,
  question    text not null check (char_length(question) between 1 and 200),
  multiple    boolean not null default false,
  closed_at   timestamptz,
  created_at  timestamptz not null default now()
);

create table if not exists public.poll_options (
  id        uuid primary key default gen_random_uuid(),
  poll_id   uuid not null references public.polls (id) on delete cascade,
  label     text not null check (char_length(label) between 1 and 80),
  position  smallint not null default 0
);
create index if not exists poll_options_poll_idx on public.poll_options (poll_id, position);

create table if not exists public.poll_votes (
  option_id   uuid not null references public.poll_options (id) on delete cascade,
  poll_id     uuid not null references public.polls (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (option_id, user_id)
);
create index if not exists poll_votes_poll_idx on public.poll_votes (poll_id);

alter table public.polls        enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes   enable row level security;
revoke all on public.polls, public.poll_options, public.poll_votes from anon, authenticated;

-- ---------------------------------------------------------------- presence
alter table public.profiles add column if not exists last_seen_at timestamptz;

-- ----------------------------------------------------------------- storage
-- Voice notes live in the same private bucket as photos and videos.
update storage.buckets
   set allowed_mime_types = array['image/*', 'video/*', 'audio/*']
 where id = 'media';
