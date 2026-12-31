-- GREASED leaderboard. Run this once in your Supabase project (SQL Editor → New query → Run).

create table if not exists public.scores (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  pilot       text    not null check (char_length(pilot) between 1 and 16),
  challenge_id text   not null check (challenge_id in
                ('calm','crosswind','storm','fog','night','wet','short','engine','windshear','goaround')),
  score       int     not null check (score between 0 and 100),
  sink_fpm    int     not null check (sink_fpm between 0 and 5000),
  assists     boolean not null default true
);

create index if not exists scores_challenge_score on public.scores (challenge_id, score desc);

-- Anyone may read the board and add a score; nobody can edit or delete through the public key.
alter table public.scores enable row level security;

drop policy if exists "read scores" on public.scores;
create policy "read scores" on public.scores for select using (true);

drop policy if exists "add scores" on public.scores;
create policy "add scores" on public.scores for insert with check (true);
