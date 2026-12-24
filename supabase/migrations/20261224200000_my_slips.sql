-- My record: slips members save from the Slip builder, graded each morning.
-- Server-only, like the other tables (RLS on, no policies).
create table if not exists public.my_slips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  legs jsonb not null,
  chance double precision,
  result text check (result in ('hit', 'miss', 'void')),
  graded_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists my_slips_user_created_idx on public.my_slips (user_id, created_at desc);
create index if not exists my_slips_open_idx on public.my_slips (date) where result is null;

alter table public.my_slips enable row level security;
