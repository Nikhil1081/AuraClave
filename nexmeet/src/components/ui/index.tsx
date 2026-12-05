import { useEffect, useRef, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, LoaderCircle, X, XCircle } from "lucide-react";

/** Initials avatar that falls back from an image to the person's first letter. */
export function Avatar({
  name,
  src,
  size = "md",
  presence
}: {
  name: string;
  src?: string | null;
  size?: "sm" | "md" | "lg";
  presence?: "online" | "offline" | "busy" | "away";
}) {
  const className = `ac-avatar${size === "sm" ? " ac-avatar-sm" : size === "lg" ? " ac-avatar-lg" : ""}`;
  const initial = name.trim().charAt(0).toUpperCase() || "?";

  const avatar = src ? (
    <img className={className} src={src} alt={name} />
  ) : (
    <span className={className} aria-hidden="true">
      {initial}
    </span>
  );

  if (!presence) return avatar;

  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      {avatar}
      <span
        className={`ac-presence ac-presence-${presence}`}
        style={{ position: "absolute", right: -1, bottom: -1 }}
        aria-label={presence}
      />
    </span>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="ac-row ac-muted" role="status">
      <LoaderCircle size={15} className="ac-spin" />
      {label ?? "Loading…"}
    </span>
  );
}

export function LoadingBlock({ rows = 3 }: { rows?: number }) {
  return (
    <div className="ac-col" aria-busy="true" aria-live="polite">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="ac-skeleton" style={{ height: 52 }} />
      ))}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="ac-empty">
      {icon && <div className="ac-empty-icon">{icon}</div>}
      <b>{title}</b>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

export function Alert({
  tone = "info",
  children,
  onDismiss
}: {
  tone?: "info" | "warning" | "danger" | "success";
  children: ReactNode;
  onDismiss?: () => void;
}) {
  const Icon = tone === "danger" ? XCircle : tone === "warning" ? AlertTriangle : tone === "success" ? CheckCircle2 : Info;
  return (
    <div className={`ac-alert ac-alert-${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon size={15} style={{ flexShrink: 0, marginTop: 1 }} />
      <div className="ac-grow">{children}</div>
      {onDismiss && (
        <button type="button" className="ac-icon-btn" onClick={onDismiss} aria-label="Dismiss">
          <X size={14} />
        </button>
      )}
    </div>
  );
}

/**
 * Modal with focus handling: focus moves in on open, Escape closes, and the
 * backdrop click closes only when the click started on the backdrop itself.
 */
export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  wide
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  /**
   * Held in a ref so the effect below does not depend on it.
   *
   * Callers pass an inline arrow, so `onClose` is a new function on every
   * render. With it in the dependency list, typing a single character in any
   * field inside a modal re-ran this effect: the cleanup restored focus to
   * whatever was focused before the modal opened, and the re-run moved focus
   * to the panel. The field lost focus after one keystroke and the modal felt
   * frozen. The effect must run when the modal opens and closes, and at no
   * other time.
   */
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;

    // Only take focus if nothing inside has claimed it already, so an
    // autoFocus field in the modal keeps the focus it just asked for.
    if (!panelRef.current?.contains(document.activeElement)) {
      panelRef.current?.focus();
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseRef.current();
    }
    document.addEventListener("keydown", onKeyDown);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="ac-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`ac-modal${wide ? " ac-modal-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={panelRef}
      >
        <div className="ac-modal-head">
          <h2 className="ac-h3">{title}</h2>
          <button type="button" className="ac-icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="ac-modal-body">{children}</div>
        {footer && <div className="ac-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  children
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="ac-field">
      <span className="ac-label">{label}</span>
      {children}
      {error ? <span className="ac-hint" style={{ color: "var(--ac-danger)" }}>{error}</span> : hint ? <span className="ac-hint">{hint}</span> : null}
    </label>
  );
}

export function Stat({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="ac-stat">
      <span className="ac-stat-value">{value}</span>
      <span className="ac-stat-label">{label}</span>
    </div>
  );
}

const PRIORITY_TONE: Record<string, string> = {
  urgent: "ac-badge-danger",
  high: "ac-badge-warning",
  medium: "ac-badge",
  low: "ac-badge"
};

export function PriorityBadge({ priority }: { priority: string }) {
  return <span className={`ac-badge ${PRIORITY_TONE[priority] ?? ""}`}>{priority.replace("_", " ")}</span>;
}

const STATUS_LABEL: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  in_review: "In review",
  completed: "Completed",
  scheduled: "Scheduled",
  live: "Live",
  ended: "Ended",
  cancelled: "Cancelled"
};

export function StatusBadge({ status }: { status: string }) {
  const tone =
    status === "live"
      ? "ac-badge-success"
      : status === "cancelled"
        ? "ac-badge-danger"
        : status === "completed"
          ? "ac-badge-success"
          : status === "in_progress"
            ? "ac-badge-accent"
            : "";
  return <span className={`ac-badge ${tone}`}>{STATUS_LABEL[status] ?? status}</span>;
}

/** Relative time for recent items, an absolute date once it stops being useful. */
export function RelativeTime({ value }: { value: string | null | undefined }) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  const diffMs = Date.now() - date.getTime();
  const minutes = Math.round(diffMs / 60_000);

  let label: string;
  if (Math.abs(minutes) < 1) label = "just now";
  else if (minutes > 0 && minutes < 60) label = `${minutes}m ago`;
  else if (minutes < 0 && minutes > -60) label = `in ${Math.abs(minutes)}m`;
  else {
    const hours = Math.round(minutes / 60);
    if (hours > 0 && hours < 24) label = `${hours}h ago`;
    else if (hours < 0 && hours > -24) label = `in ${Math.abs(hours)}h`;
    else {
      const days = Math.round(hours / 24);
      if (Math.abs(days) < 7) label = days > 0 ? `${days}d ago` : `in ${Math.abs(days)}d`;
      else label = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    }
  }

  return <time dateTime={date.toISOString()} title={date.toLocaleString()}>{label}</time>;
}

export function formatDateTime(value: string | null | undefined, timezone?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(timezone ? { timeZone: timezone } : {})
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds < 0) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m`;
  return `${seconds}s`;
}
