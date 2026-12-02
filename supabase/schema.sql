create table if not exists public.reading_state (
  file_hash text primary key,
  display_title text not null,
  author text default '',
  current_page integer not null default 1,
  scroll_ratio double precision not null default 0,
  total_pages integer not null default 0,
  bookmarks jsonb not null default '[]'::jsonb,
  is_finished boolean not null default false,
  last_read_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Index for fast sorting by recently read
create index if not exists idx_reading_state_last_read on public.reading_state (last_read_at desc);

-- For single-user personal setup, enable RLS with a permissive personal policy:
alter table public.reading_state enable row level security;

drop policy if exists "Personal access" on public.reading_state;
create policy "Personal access" on public.reading_state
  for all using (true) with check (true);
