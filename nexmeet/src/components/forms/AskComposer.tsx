import { useState } from "react";
import { Send } from "lucide-react";

/**
 * The assistant's question box, holding its own draft.
 *
 * AssistantPage renders every past question and answer above this box, and
 * answers are long. With the draft in the page, each keystroke re-rendered the
 * whole transcript.
 */
export default function AskComposer({
  disabled,
  asking,
  placeholder,
  onAsk
}: {
  disabled: boolean;
  asking: boolean;
  placeholder: string;
  onAsk: (question: string) => Promise<void> | void;
}) {
  const [question, setQuestion] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || asking || disabled) return;

    // Clear optimistically, restore if the call never got going.
    setQuestion("");
    try {
      await onAsk(trimmed);
    } catch {
      setQuestion(trimmed);
    }
  }

  return (
    <form className="ac-composer-row" onSubmit={submit}>
      <input
        className="ac-input"
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        placeholder={placeholder}
        disabled={disabled || asking}
      />
      <button type="submit" className="ac-btn ac-btn-primary" disabled={!question.trim() || asking || disabled}>
        <Send size={15} />
      </button>
    </form>
  );
}
