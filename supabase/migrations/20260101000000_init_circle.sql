-- Circle: schema for profiles, memories, messages, reactions + private media bucket.
--
-- Security model: every table has RLS ENABLED with NO policies, and anon /
-- authenticated roles have no grants. The browser can never read or write these
-- tables directly; all access goes through the Next.js server routes, which use the
-- service-role key and enforce roles/approval in code.

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  email        text not null,
  name         text not null check (char_length(name) between 1 and 80),
  username     text not null check (char_length(username) between 1 and 40),
  birthday     date not null default '2000-01-01',
  avatar_path  text,
  avatar_mime  text,
  bio          text check (char_length(bio) <= 500),
  role         text not null default 'member'  check (role in ('member', 'admin')),
  status       text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  typing_at    timestamptz,
  created_at   timestamptz not null default now()
);

create unique index profiles_username_key on public.profiles (lower(username));
create index profiles_status_idx on public.profiles (status);

-- A profile is created automatically for every new auth user. role/status are
-- ALWAYS the safe defaults here, regardless of the metadata supplied by the caller,
-- so nobody can sign themselves up as an approved admin.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  meta  jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  bday  date;
begin
  begin
    bday := (meta ->> 'birthday')::date;
  exception when others then
    bday := null;
  end;

  insert into public.profiles (id, email, name, username, birthday)
  values (
    new.id,
    new.email,
    left(coalesce(nullif(trim(meta ->> 'name'), ''), split_part(new.email, '@', 1)), 80),
    left(coalesce(nullif(trim(meta ->> 'username'), ''), split_part(new.email, '@', 1)), 40),
    coalesce(bday, date '2000-01-01')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- memories
create table public.memories (
  id           uuid primary key default gen_random_uuid(),
  author_id    uuid not null references public.profiles (id) on delete cascade,
  description  text not null check (char_length(description) between 1 and 1000),
  date         date not null,
  file_path    text not null,
  file_mime    text not null,
  file_alt     text,
  created_at   timestamptz not null default now()
);
create index memories_created_idx on public.memories (created_at desc);

-- ---------------------------------------------------------------- messages
create table public.messages (
  id           uuid primary key default gen_random_uuid(),
  author_id    uuid not null references public.profiles (id) on delete cascade,
  text         text not null check (char_length(text) between 1 and 2000),
  reply_to     uuid references public.messages (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index messages_created_idx on public.messages (created_at desc);

-- --------------------------------------------------------------- reactions
create table public.reactions (
  id           uuid primary key default gen_random_uuid(),
  author_id    uuid not null references public.profiles (id) on delete cascade,
  message_id   uuid references public.messages (id) on delete cascade,
  memory_id    uuid references public.memories (id) on delete cascade,
  kind         text not null default 'love' check (kind in ('love', 'laugh', 'celebrate')),
  created_at   timestamptz not null default now(),
  check (num_nonnulls(message_id, memory_id) = 1),
  unique (author_id, message_id),
  unique (author_id, memory_id)
);

-- ---------------------------------------------------------------- lockdown
alter table public.profiles  enable row level security;
alter table public.memories  enable row level security;
alter table public.messages  enable row level security;
alter table public.reactions enable row level security;

revoke all on public.profiles, public.memories, public.messages, public.reactions from anon, authenticated;

-- ----------------------------------------------------------------- storage
-- Private bucket. Files are only ever served through /circle-media, which checks
-- the session first and then redirects to a short-lived signed URL.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', false, 31457280, array['image/*', 'video/*'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
