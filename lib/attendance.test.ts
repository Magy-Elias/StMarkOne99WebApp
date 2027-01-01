import { expect, test } from 'vitest';
import { attendanceDays, attendanceOverview, type TeamMember } from './attendance';

const member = (id: string, over: Partial<TeamMember> = {}): TeamMember => ({
  id,
  full_name: id,
  email: `${id}@x.com`,
  role: 'user',
  created_at: '2026-12-01T08:00:00Z',
  ...over,
});
const checkIn = (member_id: string, date: string, time = '10:00') => ({ member_id, date, created_at: `${date}T${time}:00Z` });

test('lists days latest first, with who came (by check-in time) and who did not', () => {
  const team = [member('admin', { role: 'admin' }), member('mina'), member('sara'), member('tony')];
  const days = attendanceDays(
    [checkIn('mina', '2027-01-01', '11:00'), checkIn('sara', '2027-01-01', '10:00'), checkIn('tony', '2027-01-08')],
    team,
  );
  expect(days.map((d) => [d.date, d.came.map((c) => c.member.id), d.missed.map((m) => m.id)])).toEqual([
    ['2027-01-08', ['tony'], ['mina', 'sara']],
    ['2027-01-01', ['sara', 'mina'], ['tony']],
  ]);
});

test('people are not missing on days before they joined the team list (UAE date)', () => {
  // 21:00 UTC on Jan 1 is already Jan 2 in the UAE.
  const team = [member('mina'), member('new', { created_at: '2027-01-01T21:00:00Z' })];
  const days = attendanceDays([checkIn('mina', '2027-01-01'), checkIn('mina', '2027-01-02')], team);
  expect(days.map((d) => d.missed.map((m) => m.id))).toEqual([['new'], []]);
});

test('overview: percentage per member, best first, without the admin', () => {
  const team = [
    member('admin', { role: 'admin' }),
    member('mina'),
    member('sara'),
    member('tony'),
    member('late', { created_at: '2027-01-05T08:00:00Z' }),
    member('new', { created_at: '2027-01-15T08:00:00Z' }),
  ];
  const days = attendanceDays(
    [
      checkIn('mina', '2027-01-01'), checkIn('sara', '2027-01-01'),
      checkIn('mina', '2027-01-08'), checkIn('late', '2027-01-08'),
      checkIn('mina', '2027-01-15'),
    ],
    team,
  );
  const overview = (today: string) =>
    attendanceOverview(days, team, today).map((o) => [o.member.id, o.came, o.total, o.percent]);

  // Before the first check-in, everyone is listed at 0%.
  expect(attendanceOverview([], team, '2027-01-01').map((o) => o.percent)).toEqual([0, 0, 0, 0, 0]);
  // Today (Jan 15) isn't over: it only counts for mina, who already came.
  expect(overview('2027-01-15')).toEqual([
    ['late', 1, 1, 100], ['mina', 3, 3, 100], ['sara', 1, 2, 50], ['new', 0, 0, 0], ['tony', 0, 2, 0],
  ]);
  expect(overview('2027-01-16')).toEqual([
    ['mina', 3, 3, 100], ['late', 1, 2, 50], ['sara', 1, 3, 33], ['new', 0, 1, 0], ['tony', 0, 3, 0],
  ]);
});
