import { useState } from "react";
import { Field } from "../ui/index.js";

/**
 * Its own component so the code field's state does not live in MeetingsPage,
 * which renders the list of upcoming meetings underneath it.
 */
export default function JoinByCodeForm({ onJoin }: { onJoin: (code: string) => void }) {
  const [code, setCode] = useState("");

  return (
    <form
      className="ac-row"
      onSubmit={(event) => {
        event.preventDefault();
        const trimmed = code.trim().toLowerCase();
        if (trimmed) onJoin(trimmed);
      }}
    >
      <div className="ac-grow">
        <Field label="Join with a meeting code" hint="Paste a code or the last part of a meeting link.">
          <input
            className="ac-input"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="aura-3f91cd-7b2e"
          />
        </Field>
      </div>
      <button type="submit" className="ac-btn ac-btn-outline" disabled={!code.trim()} style={{ marginTop: 22 }}>
        Join
      </button>
    </form>
  );
}
