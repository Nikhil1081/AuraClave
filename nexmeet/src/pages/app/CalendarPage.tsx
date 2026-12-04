import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, ChevronLeft, ChevronRight, Info, Video } from "lucide-react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { googleApi, meetingApi, type GoogleCalendarEvent, type Meeting } from "../../api/index.js";
import { Alert, EmptyState, LoadingBlock, StatusBadge, formatDateTime } from "../../components/ui/index.js";

/**
 * A month view of AuraClave's meetings, plus the Google Calendar events of
 * anyone who has connected their account.
 *
 * Google entries are read-only here and are marked as such. Anything Google
 * holds because AuraClave put it there is filtered out, or every mirrored
 * meeting would appear twice on the same day.
 */
export default function CalendarPage() {
  const { current } = useWorkspace();
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [googleEvents, setGoogleEvents] = useState<GoogleCalendarEvent[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [upcoming, past] = await Promise.all([
        meetingApi.list({ scope: "upcoming", workspaceId: current?.id, limit: 100 }),
        meetingApi.list({ scope: "past", workspaceId: current?.id, limit: 100 })
      ]);
      setMeetings([...upcoming, ...past]);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load your calendar.");
    } finally {
      setLoading(false);
    }
  }, [current]);

  useEffect(() => {
    void load();
  }, [load]);

  // Google events for the month on screen. Failure is silent on purpose: an
  // unconnected or unreachable Google account must not break the calendar.
  useEffect(() => {
    const from = new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1);
    const to = new Date(cursor.getFullYear(), cursor.getMonth() + 2, 0);
    let active = true;

    void (async () => {
      try {
        const result = await googleApi.events({ from: from.toISOString(), to: to.toISOString() });
        if (active) setGoogleEvents(result.events.filter((event) => !event.fromAuraClave));
      } catch {
        if (active) setGoogleEvents([]);
      }
    })();

    return () => {
      active = false;
    };
  }, [cursor]);

  const googleByDay = useMemo(() => {
    const map = new Map<string, GoogleCalendarEvent[]>();
    for (const event of googleEvents) {
      if (!event.startsAt) continue;
      const key = new Date(event.startsAt).toDateString();
      const bucket = map.get(key) ?? [];
      bucket.push(event);
      map.set(key, bucket);
    }
    return map;
  }, [googleEvents]);

  const byDay = useMemo(() => {
    const map = new Map<string, Meeting[]>();
    for (const meeting of meetings) {
      const when = meeting.scheduledStart ?? meeting.actualStart;
      if (!when) continue;
      const key = new Date(when).toDateString();
      const bucket = map.get(key) ?? [];
      bucket.push(meeting);
      map.set(key, bucket);
    }
    return map;
  }, [meetings]);

  const weeks = useMemo(() => buildMonthGrid(cursor), [cursor]);
  const selected = selectedDay ? (byDay.get(selectedDay) ?? []) : [];
  const selectedGoogle = selectedDay ? (googleByDay.get(selectedDay) ?? []) : [];

  return (
    <div className="ac-page">
      <div className="ac-page-head">
        <div>
          <h1 className="ac-h1">Calendar</h1>
          <p>Meetings scheduled in AuraClave, and your Google Calendar if you have connected it.</p>
        </div>
        <div className="ac-row">
          <button
            type="button"
            className="ac-icon-btn"
            onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
            aria-label="Previous month"
          >
            <ChevronLeft size={17} />
          </button>
          <b style={{ minWidth: 150, textAlign: "center" }}>
            {cursor.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
          </b>
          <button
            type="button"
            className="ac-icon-btn"
            onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
            aria-label="Next month"
          >
            <ChevronRight size={17} />
          </button>
          <Link className="ac-btn ac-btn-primary ac-btn-sm" to="/app/meetings">
            <Video size={14} />
            Schedule
          </Link>
        </div>
      </div>

      {/* Only shown when there is genuinely nothing external to show. Google
          sync exists now, so the old unconditional "not implemented" notice
          would have been a plain untruth once someone connected an account. */}
      {googleEvents.length === 0 && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="info">
            <Info size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
            This shows AuraClave meetings only. Connect Google in Settings to see your Google Calendar here too.
            Microsoft calendars are not supported yet.
          </Alert>
        </div>
      )}

      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="danger" onDismiss={() => setError("")}>
            {error}
          </Alert>
        </div>
      )}

      {loading ? (
        <LoadingBlock rows={5} />
      ) : (
        <>
          <div className="ac-panel" style={{ marginBottom: 20 }}>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(7, 1fr)",
                borderBottom: "1px solid var(--ac-border)"
              }}
            >
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
                <div key={day} className="ac-small ac-dim" style={{ padding: "10px 12px", fontWeight: 700 }}>
                  {day}
                </div>
              ))}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)" }}>
              {weeks.flat().map((day) => {
                const key = day.toDateString();
                const dayMeetings = byDay.get(key) ?? [];
                const inMonth = day.getMonth() === cursor.getMonth();
                const isToday = key === new Date().toDateString();

                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setSelectedDay(dayMeetings.length ? key : null)}
                    style={{
                      minHeight: 86,
                      padding: 8,
                      border: 0,
                      borderRight: "1px solid var(--ac-border)",
                      borderBottom: "1px solid var(--ac-border)",
                      background: selectedDay === key ? "var(--ac-surface-active)" : "transparent",
                      color: inMonth ? "var(--ac-text)" : "var(--ac-text-muted)",
                      textAlign: "left",
                      cursor: dayMeetings.length ? "pointer" : "default",
                      font: "inherit"
                    }}
                    aria-label={`${day.toLocaleDateString()}, ${dayMeetings.length} meetings`}
                  >
                    <span
                      className="ac-small"
                      style={{
                        fontWeight: isToday ? 700 : 500,
                        color: isToday ? "var(--ac-accent-text)" : undefined
                      }}
                    >
                      {day.getDate()}
                    </span>
                    <div className="ac-col" style={{ gap: 3, marginTop: 5 }}>
                      {dayMeetings.slice(0, 2).map((meeting) => (
                        <span
                          key={meeting.id}
                          className="ac-small ac-truncate"
                          style={{
                            padding: "1px 5px",
                            borderRadius: 4,
                            background: meeting.status === "live" ? "var(--ac-success-soft)" : "var(--ac-accent-soft)",
                            color: meeting.status === "live" ? "var(--ac-success)" : "var(--ac-accent-text)",
                            fontSize: 10
                          }}
                        >
                          {meeting.title}
                        </span>
                      ))}
                      {(googleByDay.get(key) ?? []).slice(0, 1).map((event) => (
                        <span
                          key={event.id}
                          className="ac-small ac-truncate"
                          style={{
                            padding: "1px 5px",
                            borderRadius: 4,
                            background: "var(--ac-surface-active)",
                            color: "var(--ac-text-muted)",
                            fontSize: 10
                          }}
                          title={`Google Calendar: ${event.title}`}
                        >
                          {event.title}
                        </span>
                      ))}
                      {dayMeetings.length + (googleByDay.get(key)?.length ?? 0) > 3 && (
                        <span className="ac-small ac-dim" style={{ fontSize: 10 }}>
                          +{dayMeetings.length + (googleByDay.get(key)?.length ?? 0) - 3} more
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {selectedDay && (selected.length > 0 || selectedGoogle.length > 0) && (
            <section className="ac-panel">
              <div className="ac-panel-head">
                <h2 className="ac-h3">{new Date(selectedDay).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</h2>
                <button type="button" className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => setSelectedDay(null)}>
                  Close
                </button>
              </div>
              <div className="ac-panel-body">
                <div className="ac-list">
                  {selected.map((meeting) => (
                    <div key={meeting.id} className="ac-list-row">
                      <div className="ac-grow">
                        <div className="ac-row" style={{ gap: 8 }}>
                          <b>{meeting.title}</b>
                          <StatusBadge status={meeting.status} />
                        </div>
                        <div className="ac-small ac-dim">
                          {formatDateTime(meeting.scheduledStart ?? meeting.actualStart, meeting.timezone)}
                        </div>
                      </div>
                      {meeting.status !== "ended" && meeting.status !== "cancelled" && (
                        <Link className="ac-btn ac-btn-primary ac-btn-sm" to={`/meeting/${meeting.roomName}`}>
                          Join
                        </Link>
                      )}
                    </div>
                  ))}

                  {selectedGoogle.map((event) => (
                    <div key={event.id} className="ac-list-row">
                      <div className="ac-grow">
                        <div className="ac-row" style={{ gap: 8 }}>
                          <b>{event.title}</b>
                          <span className="ac-badge">Google</span>
                        </div>
                        <div className="ac-small ac-dim">
                          {event.allDay
                            ? "All day"
                            : event.startsAt
                              ? new Date(event.startsAt).toLocaleTimeString(undefined, {
                                  hour: "numeric",
                                  minute: "2-digit"
                                })
                              : ""}
                          {event.location ? ` · ${event.location}` : ""}
                        </div>
                      </div>
                      {event.htmlLink && (
                        <a
                          className="ac-btn ac-btn-outline ac-btn-sm"
                          href={event.htmlLink}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}

          {meetings.length === 0 && (
            <EmptyState
              icon={<CalendarDays size={20} />}
              title="Nothing on the calendar"
              description="Schedule a meeting and it appears here for everyone invited."
            />
          )}
        </>
      )}
    </div>
  );
}

/** Six Monday-first weeks covering the month, padded from adjacent months. */
function buildMonthGrid(monthStart: Date): Date[][] {
  const first = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const gridStart = new Date(first);
  gridStart.setDate(first.getDate() - offset);

  const weeks: Date[][] = [];
  for (let week = 0; week < 6; week += 1) {
    const days: Date[] = [];
    for (let day = 0; day < 7; day += 1) {
      const date = new Date(gridStart);
      date.setDate(gridStart.getDate() + week * 7 + day);
      days.push(date);
    }
    weeks.push(days);
  }
  return weeks;
}
