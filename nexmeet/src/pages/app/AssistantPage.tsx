import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, Send, Sparkles, TriangleAlert } from "lucide-react";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import { aiApi, ApiError, type AiStatus, type AssistantAnswer } from "../../api/index.js";
import { Alert, EmptyState, Spinner } from "../../components/ui/index.js";

interface Turn {
  question: string;
  answer: AssistantAnswer | null;
  error?: string;
}

const SUGGESTIONS = [
  "What happened in my last meeting?",
  "What decisions were made this week?",
  "What tasks are still pending?",
  "Which meetings discussed the roadmap?"
];

/**
 * The meeting assistant.
 *
 * Answers are grounded in transcripts the signed-in user is authorised to
 * read, and the server marks an answer ungrounded when the material does not
 * contain it. That flag is surfaced plainly here rather than letting a
 * confident-sounding guess pass as an answer.
 */
export default function AssistantPage() {
  const { current } = useWorkspace();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await aiApi.status());
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns.length, asking]);

  async function ask(text: string) {
    const trimmed = text.trim();
    if (!trimmed || asking) return;

    setTurns((existing) => [...existing, { question: trimmed, answer: null }]);
    setQuestion("");
    setAsking(true);

    try {
      const answer = await aiApi.ask({ question: trimmed, workspaceId: current?.id });
      setTurns((existing) =>
        existing.map((turn, index) => (index === existing.length - 1 ? { ...turn, answer } : turn))
      );
    } catch (error) {
      const message =
        error instanceof ApiError && error.isUnavailable
          ? error.message
          : error instanceof Error
            ? error.message
            : "The assistant could not answer that.";
      setTurns((existing) =>
        existing.map((turn, index) => (index === existing.length - 1 ? { ...turn, error: message } : turn))
      );
    } finally {
      setAsking(false);
    }
  }

  return (
    <div className="ac-page">
      <div className="ac-page-head">
        <div>
          <h1 className="ac-h1">AI assistant</h1>
          <p>Ask about your meetings. Answers come only from transcripts and summaries you have access to.</p>
        </div>
      </div>

      {status && !status.configured && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="warning">{status.message}</Alert>
        </div>
      )}

      {status?.configured && (
        <div style={{ marginBottom: 16 }}>
          <span className="ac-badge ac-badge-success">
            <Sparkles size={11} /> {status.configuredModel}
          </span>{" "}
          <span className="ac-badge">{Object.keys(status.languages).length} languages</span>
        </div>
      )}

      <div className="ac-panel">
        <div className="ac-panel-body" style={{ minHeight: 340, display: "flex", flexDirection: "column", gap: 20 }}>
          {turns.length === 0 ? (
            <EmptyState
              icon={<Bot size={20} />}
              title="Ask about a meeting"
              description="The assistant reads transcripts and summaries from meetings you hosted, were invited to, or attended. It will say so when the answer is not in them."
              action={
                <div className="ac-row" style={{ flexWrap: "wrap", justifyContent: "center" }}>
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      className="ac-btn ac-btn-outline ac-btn-sm"
                      onClick={() => void ask(suggestion)}
                      disabled={!status?.configured}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              }
            />
          ) : (
            turns.map((turn, index) => (
              <div key={index} className="ac-col">
                <div className="ac-list-row" style={{ background: "var(--ac-accent-soft)", borderColor: "transparent" }}>
                  <b>{turn.question}</b>
                </div>

                {turn.error ? (
                  <Alert tone="warning">{turn.error}</Alert>
                ) : !turn.answer ? (
                  <Spinner label="Reading your meetings…" />
                ) : (
                  <div className="ac-card">
                    {!turn.answer.grounded && (
                      <div style={{ marginBottom: 12 }}>
                        <Alert tone="warning">
                          <TriangleAlert size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                          The available transcripts do not contain this. What follows explains what is missing rather
                          than answering the question.
                        </Alert>
                      </div>
                    )}
                    <p style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.7 }}>{turn.answer.answer}</p>
                    <div className="ac-row" style={{ marginTop: 12, flexWrap: "wrap" }}>
                      <span className="ac-badge">
                        {turn.answer.meetingsSearched} {turn.answer.meetingsSearched === 1 ? "meeting" : "meetings"} searched
                      </span>
                      {turn.answer.model !== "none" && <span className="ac-badge">{turn.answer.model}</span>}
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>

        <div className="ac-composer">
          <form
            className="ac-composer-row"
            onSubmit={(event) => {
              event.preventDefault();
              void ask(question);
            }}
          >
            <input
              className="ac-input"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder={status?.configured ? "Ask about your meetings…" : "AI is not configured on this server"}
              disabled={!status?.configured || asking}
            />
            <button
              type="submit"
              className="ac-btn ac-btn-primary"
              disabled={!question.trim() || asking || !status?.configured}
            >
              <Send size={15} />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
