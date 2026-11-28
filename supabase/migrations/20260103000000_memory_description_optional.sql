-- Memory descriptions are optional.
alter table public.memories alter column description drop not null;
alter table public.memories drop constraint if exists memories_description_check;
alter table public.memories
  add constraint memories_description_check
  check (description is null or char_length(description) <= 1000);
