import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { isAdmin } from '@/lib/roles';
import { getViewer } from '@/lib/viewer';
import { TEAM_TIME_ZONE, teamToday } from '@/lib/status';
import { attendanceDays, attendanceOverview, type CheckIn, type MemberAttendance, type TeamMember } from '@/lib/attendance';
import { CalendarIcon, CheckIcon, CloseIcon, UsersIcon } from '@/components/icons';

const dayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  });
const timeLabel = (timestamp: string) =>
  new Date(timestamp).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TEAM_TIME_ZONE });

/** Every check-in. Supabase returns at most 1000 rows at a time, so it's read in parts. */
async function loadCheckIns(supabase: Awaited<ReturnType<typeof createClient>>) {
  const rows: CheckIn[] = [];
  for (;;) {
    const { data, error, count } = await supabase
      .from('attendance')
      .select('member_id, date, created_at', { count: 'exact' })
      .order('created_at')
      .order('id')
      .range(rows.length, rows.length + 999);
    if (error) return { rows, error };
    rows.push(...(data as CheckIn[]));
    if (!data.length || rows.length >= (count ?? 0)) return { rows, error: null };
  }
}

// Attendance, admin only. Two tabs: who came and who didn't, day by day, and
// each member's attendance percentage so far (?tab=overview).
// Members check in by scanning the day's QR code in the mobile app.
export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ date?: string | string[]; tab?: string | string[] }> }) {
  if (!isAdmin(await getViewer())) {
    return (
      <section className="page">
        <h1>Attendance</h1>
        <p className="error">Only the admin can open this page.</p>
      </section>
    );
  }

  const { date, tab } = await searchParams;
  const supabase = await createClient();
  const [checkIns, team] = await Promise.all([
    loadCheckIns(supabase),
    supabase.from('users').select('id, full_name, email, role, created_at').order('full_name'),
  ]);
  const error = checkIns.error ?? team.error;
  const members: TeamMember[] = team.data ?? [];
  const days = error ? [] : attendanceDays(checkIns.rows, members);
  const day = days.find((d) => d.date === date) ?? days[0];
  const today = teamToday();
  const isToday = day?.date === today;
  const overview = tab === 'overview';

  return (
    <section className="page page-full page-spaced">
      <header className="page-header">
        <div>
          <h1>Attendance</h1>
          <p className="muted">Who came and who didn’t, and each member’s attendance so far.</p>
        </div>
      </header>

      <nav className="tabs" aria-label="Attendance views">
        <Link href="/attendance" className={`tab${overview ? '' : ' is-active'}`} aria-current={overview ? undefined : 'page'}>
          <CalendarIcon size={17} /> By day
        </Link>
        <Link href="/attendance?tab=overview" className={`tab${overview ? ' is-active' : ''}`} aria-current={overview ? 'page' : undefined}>
          <UsersIcon size={17} /> Members overview
        </Link>
      </nav>

      {error ? (
        <p className="error">Could not load attendance: {error.message}</p>
      ) : !day ? (
        <div className="empty-state">
          <CalendarIcon size={28} />
          <p>No attendance yet. Days appear here once members scan the QR code in the mobile app.</p>
        </div>
      ) : overview ? (
        <Overview rows={attendanceOverview(days, members, today)} />
      ) : (
        <div className="attendance">
          <nav className="attendance-days" aria-label="Days">
            {days.map((d) => (
              <Link
                key={d.date}
                href={`/attendance?date=${d.date}`}
                className={`attendance-day${d === day ? ' is-active' : ''}`}
                aria-current={d === day ? 'page' : undefined}
              >
                <strong>{dayLabel(d.date)}</strong>
                <span className="muted">{d.came.length} came · {d.missed.length} didn’t</span>
              </Link>
            ))}
          </nav>

          <div className="attendance-detail">
            <h2 className="attendance-title">{dayLabel(day.date)}{isToday && ' (today)'}</h2>

            <section className="members-group" aria-labelledby="attendance-came">
              <h3 id="attendance-came">Came <span className="tab-count">{day.came.length}</span></h3>
              <ul className="members-grid">
                {day.came.map(({ member, at }) => (
                  <MemberCard key={member.id} member={member}>
                    <span className="status-badge completed member-role"><CheckIcon size={14} /> {timeLabel(at)}</span>
                  </MemberCard>
                ))}
              </ul>
            </section>

            <section className="members-group" aria-labelledby="attendance-missed">
              <h3 id="attendance-missed">
                {isToday ? 'Not checked in yet' : 'Didn’t come'} <span className="tab-count">{day.missed.length}</span>
              </h3>
              {day.missed.length === 0 ? (
                <p className="muted">Everyone came.</p>
              ) : (
                <ul className="members-grid">
                  {day.missed.map((member) => (
                    <MemberCard key={member.id} member={member}>
                      {isToday ? (
                        <span className="status-badge pending member-role">Not yet</span>
                      ) : (
                        <span className="status-badge declined member-role"><CloseIcon size={14} /> Absent</span>
                      )}
                    </MemberCard>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </section>
  );
}

/** Each member's name with their attendance percentage as a progress bar. */
function Overview({ rows }: { rows: MemberAttendance[] }) {
  return (
    <ul className="attendance-overview">
      {rows.map(({ member, came, total, percent }) => {
        const name = member.full_name || member.email;
        return (
          <li key={member.id}>
            <strong dir="auto">{name}</strong>
            {percent === null ? (
              <span className="muted attendance-none">No days yet</span>
            ) : (
              <>
                <span
                  className="bar-track"
                  role="progressbar"
                  aria-label={`${name}’s attendance`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                >
                  {percent > 0 && <span className="bar-fill" style={{ width: `${percent}%` }} />}
                </span>
                <span className="bar-row-value">
                  {percent}% <small>{came} of {total} {total === 1 ? 'day' : 'days'}</small>
                </span>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function MemberCard({ member, children }: { member: TeamMember; children: React.ReactNode }) {
  return (
    <li className="member-card">
      <span className="sidebar-avatar member-avatar" aria-hidden="true">
        {(member.full_name || member.email)[0]?.toUpperCase()}
      </span>
      <div className="member-info">
        <strong dir="auto">{member.full_name || member.email}</strong>
      </div>
      {children}
    </li>
  );
}
