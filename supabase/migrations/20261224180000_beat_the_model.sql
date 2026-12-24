-- Beat the Model: the free daily pick'em.
-- Only the site's server (service role) reads or writes these tables; the
-- browser goes through /api/pickem. RLS is on with no policies, so the public
-- and signed-in browser keys can't touch them directly.

create table if not exists public.pickem_slates (
  date date primary key,
  questions jsonb not null default '[]'::jsonb,
  graded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pickem_entries (
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null references public.pickem_slates(date) on delete cascade,
  answers jsonb not null default '{}'::jsonb,
  score integer not null default 0,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, date)
);

create index if not exists pickem_entries_date_idx on public.pickem_entries (date);

create table if not exists public.pickem_winners (
  week_start date primary key,
  user_id uuid references auth.users(id) on delete set null,
  score integer not null,
  credited_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.pickem_slates enable row level security;
alter table public.pickem_entries enable row level security;
alter table public.pickem_winners enable row level security;
