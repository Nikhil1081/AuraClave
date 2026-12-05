/**
 * Routes that live outside the /app shell.
 *
 * The server stores notification links relative to the site root, not to the
 * shell — `/tasks/<id>` is a page inside /app, while `/invite?token=…` and
 * `/meeting/<room>` are top-level routes of their own. Prefixing everything
 * with /app, as both call sites used to, sent an invitation to
 * /app/invite?token=… , which matches no route at all, so the notification
 * that told someone they had been invited to a workspace led nowhere.
 *
 * The trailing slashes matter: "/meeting/" must not match "/meetings/<id>",
 * which really is inside the shell.
 */
const TOP_LEVEL_PREFIXES = ["/invite", "/meeting/", "/watch/", "/auth", "/reset-password", "/verify-email", "/setup"];

export function resolveNotificationLink(link: string): string {
  if (link.startsWith("/app")) return link;
  if (TOP_LEVEL_PREFIXES.some((prefix) => link.startsWith(prefix))) return link;
  return `/app${link}`;
}
