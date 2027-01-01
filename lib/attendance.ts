import { TEAM_TIME_ZONE } from '@/lib/status';

// Attendance (see supabase/migrations/20270101000000_attendance.sql): members
// check in on the mobile app by scanning the day's QR code. A row in
// `attendance` = that member came that day; there are no rows for absences, so
// "didn't come" is everyone else on the team list.

export type CheckIn = { member_id: string; date: string; created_at: string };
export type TeamMember = { id: string; full_name: string; email: string; role: 'admin' | 'user'; created_at: string };

export type AttendanceDay = {
  /** "YYYY-MM-DD" (UAE date). */
  date: string;
  /** In the order they checked in. */
  came: { member: TeamMember; at: string }[];
  missed: TeamMember[];
};

/** A timestamp's UAE date as "YYYY-MM-DD". */
const teamDate = (timestamp: string) => new Date(timestamp).toLocaleDateString('en-CA', { timeZone: TEAM_TIME_ZONE });

/**
 * Every day with at least one check-in, latest first, with who came and who
 * didn't. Not counted as missing: the admin (can't check in), and anyone added
 * to the team list after that day.
 */
export function attendanceDays(checkIns: CheckIn[], team: TeamMember[]): AttendanceDay[] {
  const byId = new Map(team.map((m) => [m.id, m]));
  const expected = team.filter((m) => m.role !== 'admin').map((m) => ({ member: m, joined: teamDate(m.created_at) }));

  const byDate = new Map<string, CheckIn[]>();
  for (const c of checkIns) {
    const day = byDate.get(c.date);
    if (day) day.push(c);
    else byDate.set(c.date, [c]);
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, rows]) => {
      const here = new Set(rows.map((r) => r.member_id));
      return {
        date,
        came: rows
          .flatMap((r) => {
            const member = byId.get(r.member_id);
            return member ? [{ member, at: r.created_at }] : [];
          })
          .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
        missed: expected.filter(({ member, joined }) => joined <= date && !here.has(member.id)).map(({ member }) => member),
      };
    });
}

export type MemberAttendance = {
  member: TeamMember;
  came: number;
  /** Days that count for this member (see attendanceOverview). */
  total: number;
  /** 0–100, rounded; null when no day counts for them yet. */
  percent: number | null;
};

/**
 * Each member's attendance so far, best first: days they came out of the days
 * in attendanceDays() that count for them. Today only counts for those who have
 * already checked in, so nobody's percentage drops before the day is over.
 */
export function attendanceOverview(days: AttendanceDay[], team: TeamMember[], today: string): MemberAttendance[] {
  const came = new Map<string, number>();
  const missed = new Map<string, number>();
  const add = (counts: Map<string, number>, id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const day of days) {
    day.came.forEach((c) => add(came, c.member.id));
    if (day.date < today) day.missed.forEach((m) => add(missed, m.id));
  }

  return team
    .filter((m) => m.role !== 'admin')
    .map((member) => {
      const c = came.get(member.id) ?? 0;
      const total = c + (missed.get(member.id) ?? 0);
      return { member, came: c, total, percent: total ? Math.round((c / total) * 100) : null };
    })
    .sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1) || a.member.full_name.localeCompare(b.member.full_name));
}
