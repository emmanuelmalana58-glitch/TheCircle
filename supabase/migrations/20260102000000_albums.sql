-- Circle: albums (named collections of memories).
--
-- Same security model as the other tables: RLS enabled with NO policies and no grants
-- for anon/authenticated, so only the Next.js server routes (service role) can touch them.
-- Run this once on an existing database (SQL Editor, or `npm run db:reset` locally).

create table if not exists public.albums (
  id           uuid primary key default gen_random_uuid(),
  author_id    uuid not null references public.profiles (id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 80),
  description  text check (char_length(description) <= 500),
  created_at   timestamptz not null default now()
);
create index if not exists albums_created_idx on public.albums (created_at desc);

-- A memory can live in many albums; deleting an album or a memory cleans up the links.
create table if not exists public.album_memories (
  album_id     uuid not null references public.albums (id) on delete cascade,
  memory_id    uuid not null references public.memories (id) on delete cascade,
  added_at     timestamptz not null default now(),
  primary key (album_id, memory_id)
);
create index if not exists album_memories_memory_idx on public.album_memories (memory_id);

alter table public.albums        enable row level security;
alter table public.album_memories enable row level security;

revoke all on public.albums, public.album_memories from anon, authenticated;
