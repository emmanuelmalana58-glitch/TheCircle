-- Circle: indexes for the unlimited, paged memories feed.
--
-- The feed has NO size limit and nothing ever deletes older memories automatically. It is read newest-first in pages
-- (48 at a time) with a keyset cursor on (created_at, id), so these indexes keep every page fast however many memories exist.
--
-- Purely additive and safe to run on a live database: it creates two indexes (if they don't exist yet) and changes no data.
-- Run once in the SQL Editor (or `npm run db:reset` locally). Re-running it does nothing.

-- Page N+1 starts exactly where page N ended: "created_at < x or (created_at = x and id < y)", newest first.
create index if not exists memories_created_id_idx on public.memories (created_at desc, id desc);

-- Heart counts are read for just the memories on a page (where memory_id in (...)).
create index if not exists reactions_memory_idx on public.reactions (memory_id);
