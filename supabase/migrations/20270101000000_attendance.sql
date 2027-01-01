-- Attendance by daily QR code (mobile app, StMarkOne99MobileApp).
--
-- • The admin's phone shows today's QR code. It holds a secret token that
--   changes every day ("today" is the UAE date).
-- • Team members scan it to check in, once per day. The admin can't check in.
-- • Members see their own check-ins; the admin sees everyone's.
-- • The app can't write these tables directly, only through the functions below.

create table if not exists public.attendance_sessions (
  date       date primary key,
  token      text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);
alter table public.attendance_sessions enable row level security;
-- No policies: only attendance_daily_session() (admin) gives out the token.

create table if not exists public.attendance (
  id         uuid primary key default gen_random_uuid(),
  member_id  uuid not null references public.users (id) on delete cascade,
  date       date not null,
  scanned_by text not null default 'daily_qr',
  created_at timestamptz not null default now(),
  constraint attendance_once_a_day unique (member_id, date)
);
create index if not exists attendance_date_idx on public.attendance (date);
alter table public.attendance enable row level security;

revoke all on public.attendance_sessions from anon, authenticated;
revoke all on public.attendance from anon, authenticated;
grant select on public.attendance to authenticated;

drop policy if exists "Members read their own attendance, admin reads all" on public.attendance;
create policy "Members read their own attendance, admin reads all"
  on public.attendance for select
  to authenticated
  using (public.is_admin() or member_id = public.my_member_id());

-- Admin: today's QR token (made the first time it's asked for each day).
create or replace function public.attendance_daily_session()
returns table (date date, token text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  today date := (now() at time zone 'Asia/Dubai')::date;
begin
  if not public.is_admin() then
    raise exception 'Only the admin can show the attendance QR' using errcode = '42501';
  end if;
  insert into public.attendance_sessions (date) values (today) on conflict (date) do nothing;
  return query select s.date, s.token from public.attendance_sessions s where s.date = today;
end $$;

-- Team member: check in for today with the scanned token.
create or replace function public.attendance_check_in(p_token text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  today date := (now() at time zone 'Asia/Dubai')::date;
  me uuid := public.my_member_id();
begin
  if me is null then
    raise exception 'Only team members can check in' using errcode = '42501';
  end if;
  if public.is_admin() then
    raise exception 'The admin can''t check in as a member' using errcode = '42501';
  end if;
  if not exists (select 1 from public.attendance_sessions s where s.date = today and s.token = trim(p_token)) then
    raise exception 'This QR code is not valid today. Ask the admin to show today''s code.';
  end if;
  insert into public.attendance (member_id, date) values (me, today)
  on conflict on constraint attendance_once_a_day do nothing;
  if not found then
    raise exception 'You already checked in today';
  end if;
end $$;

revoke all on function public.attendance_daily_session() from public, anon;
revoke all on function public.attendance_check_in(text) from public, anon;
grant execute on function public.attendance_daily_session() to authenticated;
grant execute on function public.attendance_check_in(text) to authenticated;
