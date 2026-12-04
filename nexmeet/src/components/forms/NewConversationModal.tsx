import { useEffect, useRef, useState } from "react";
import type { PublicUser } from "../../api/index.js";
import { Avatar, Modal } from "../ui/index.js";

/**
 * The "new conversation" people picker.
 *
 * Keeps the query local so typing does not re-render the message list behind
 * the modal, debounces so one request goes out per search rather than one per
 * keystroke, and ignores a response that is no longer the current query —
 * without that last guard a slow reply for "al" could land after the reply for
 * "alex" and leave the list showing results the box no longer matches.
 */
export default function NewConversationModal({
  open,
  onClose,
  onSearch,
  onPick
}: {
  open: boolean;
  onClose: () => void;
  onSearch: (query: string) => Promise<PublicUser[]>;
  onPick: (personId: string) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<PublicUser[]>([]);
  const [searching, setSearching] = useState(false);
  const requestId = useRef(0);

  // Reset when the modal is reopened, so last time's results are not showing.
  useEffect(() => {
    if (!open) {
      setQuery("");
      setPeople([]);
    }
  }, [open]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setPeople([]);
      setSearching(false);
      return;
    }

    const id = ++requestId.current;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const results = await onSearch(trimmed);
        if (id === requestId.current) setPeople(results);
      } catch {
        if (id === requestId.current) setPeople([]);
      } finally {
        if (id === requestId.current) setSearching(false);
      }
    }, 300);

    return () => window.clearTimeout(timer);
    // onSearch is a fresh closure on each render of the parent; including it
    // would restart the timer constantly and defeat the debounce.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  return (
    <Modal open={open} title="New conversation" onClose={onClose}>
      <input
        className="ac-input"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search people in this workspace"
        autoFocus
      />
      <div className="ac-list">
        {people.map((person) => (
          <button
            key={person.id}
            type="button"
            className="ac-list-row ac-list-row-interactive"
            onClick={() => void onPick(person.id)}
          >
            <Avatar
              name={person.fullName}
              src={person.avatarUrl}
              size="sm"
              presence={person.isOnline ? "online" : "offline"}
            />
            <div className="ac-grow">
              <b>{person.fullName}</b>
              <div className="ac-small ac-dim">{person.email}</div>
            </div>
          </button>
        ))}
        {query.trim() && !searching && people.length === 0 && (
          <p className="ac-small ac-dim">Nobody in this workspace matches that.</p>
        )}
      </div>
    </Modal>
  );
}
