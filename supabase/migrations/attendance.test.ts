// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { beforeEach, describe, expect, it } from 'vitest';

// Runs the attendance migration on an in-memory Postgres, calling it as the
// "authenticated" role so the access rules apply. Stand-in: auth.jwt() returns
// the email in `who`; the role helpers are the same as in 20261129000000.

const MIGRATION = readFileSync(fileURLToPath(new URL('./20270101000000_attendance.sql', import.meta.url)), 'utf8');
let db: PGlite;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; grant usage on schema auth to authenticated;
    create table auth.who (email text); insert into auth.who values ('');
    grant select on auth.who to authenticated;
    create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('email', (select email from auth.who)) $$;
    create table public.users (id uuid primary key default gen_random_uuid(), full_name text, email text, role text default 'user');
    insert into public.users (full_name, email, role) values ('Admin', 'admin@x.com', 'admin'), ('Mina', 'mina@x.com', 'user'), ('Sara', 'sara@x.com', 'user');
    create function public.my_member_id() returns uuid language sql stable security definer as
      $$ select id from public.users where email = lower(auth.jwt() ->> 'email') $$;
    create function public.is_admin() returns boolean language sql stable security definer as
      $$ select exists (select 1 from public.users where email = lower(auth.jwt() ->> 'email') and role = 'admin') $$;
  `);
  await db.exec(MIGRATION);
});

/** Run a query as this signed-in account. */
async function as<T = Record<string, unknown>>(email: string, sql: string, params: unknown[] = []) {
  await db.query('update auth.who set email = $1', [email]);
  await db.exec('set role authenticated');
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const session = async () => (await as<{ token: string }>('admin@x.com', 'select date::text, token from public.attendance_daily_session()'))[0];
const checkIn = (email: string, token: string) => as(email, 'select public.attendance_check_in($1)', [token]);

describe('attendance', () => {
  it('gives the admin one token per day, and nobody else', async () => {
    const first = await session();
    expect(first.token).toMatch(/^[0-9a-f]{32}$/);
    expect(await session()).toEqual(first);
    await expect(as('mina@x.com', 'select * from public.attendance_daily_session()')).rejects.toThrow(/Only the admin/);
    await expect(as('mina@x.com', 'select * from public.attendance_sessions')).rejects.toThrow(/permission denied/);
  });

  it('checks a member in once', async () => {
    const { token } = await session();
    await checkIn('mina@x.com', token);
    await expect(checkIn('mina@x.com', token)).rejects.toThrow(/already checked in/);
    expect(await as('mina@x.com', 'select * from public.attendance')).toHaveLength(1);
  });

  it('refuses wrong codes, yesterday’s code, the admin and outsiders', async () => {
    const { token } = await session();
    await expect(checkIn('mina@x.com', 'nope')).rejects.toThrow(/not valid today/);
    await expect(checkIn('admin@x.com', token)).rejects.toThrow(/admin can't check in/);
    await expect(checkIn('stranger@x.com', token)).rejects.toThrow(/Only team members/);
    await db.exec('update public.attendance_sessions set date = date - 1');
    await expect(checkIn('mina@x.com', token)).rejects.toThrow(/not valid today/);
    expect((await session()).token).not.toBe(token);
  });

  it('members see only themselves, the admin sees everyone, and no one can write directly', async () => {
    const { token } = await session();
    await checkIn('mina@x.com', token);
    await checkIn('sara@x.com', token);
    expect(await as('sara@x.com', 'select * from public.attendance')).toHaveLength(1);
    expect(await as('admin@x.com', 'select * from public.attendance')).toHaveLength(2);
    await expect(
      as('mina@x.com', "insert into public.attendance (member_id, date) select id, '2027-01-01' from public.users limit 1"),
    ).rejects.toThrow(/permission denied/);
  });
});
