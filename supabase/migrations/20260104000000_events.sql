-- Circle: calendar events with an admin approval workflow.
--
-- Same security model as the other tables: RLS enabled with NO policies and no grants
-- for anon/authenticated, so only the Next.js server routes (service role) can touch them.
-- Run this once on an existing database (SQL Editor, or `npm run db:reset` locally).
--
-- Members propose events (status = 'pending'). The Circle admin approves or rejects them.
-- Only 'approved' events are visible to the whole circle; pending / rejected ones are visible
-- to their author, and pending ones to the admin.

create table if not exists public.events (
  id           uuid primary key default gen_random_uuid(),
  author_id    uuid not null references public.profiles (id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 100),
  event_date   date not null,
  event_time   time,
  category     text not null default 'Hangout'
               check (category in ('Hangout', 'Birthday', 'Celebration', 'Trip', 'Reminder', 'Other')),
  notes        text check (char_length(notes) <= 500),
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by  uuid references public.profiles (id) on delete set null,
  reviewed_at  timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists events_date_idx   on public.events (event_date);
create index if not exists events_status_idx on public.events (status);
create index if not exists events_author_idx on public.events (author_id);

alter table public.events enable row level security;
revoke all on public.events from anon, authenticated;
