-- Live tracker: the day's free pick in each sport, fixed the first time it's
-- shown so it can be followed through its game, and whether the "it hit"
-- alert went out (alerted_at), so it's only ever sent once.
-- Server-only, like the Beat the Model tables.
create table if not exists public.free_pick_log (
  date date not null,
  sport text not null,
  pick jsonb not null,
  alerted_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (date, sport)
);

alter table public.free_pick_log enable row level security;
