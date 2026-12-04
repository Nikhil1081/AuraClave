import { useCallback, useEffect, useState } from "react";
import { BarChart3, Check, ChevronUp, MessageCircleQuestion, Plus, X } from "lucide-react";
import { engagementApi, type MeetingQuestion, type Poll } from "../api/index.js";
import { useSocketEvent } from "../hooks/useSocketEvent.js";
import { SOCKET_EVENTS } from "../lib/socket.js";

/**
 * Polls and Q&A, alongside the meeting.
 *
 * Every visibility rule is enforced on the server — a non-host is sent null
 * tallies while a poll is open, and an anonymous asker is never serialised to
 * anyone. This component only renders what it was given, so there is nothing
 * here to work around by reading the network tab.
 */
export default function MeetingEngagementPanel({
  meetingId,
  isHost,
  onClose
}: {
  meetingId: string;
  isHost: boolean;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"polls" | "qa">("polls");
  const [polls, setPolls] = useState<Poll[]>([]);
  const [questions, setQuestions] = useState<MeetingQuestion[]>([]);
  const [error, setError] = useState("");
  const [composing, setComposing] = useState(false);

  const load = useCallback(async () => {
    if (!meetingId) return;
    try {
      const [pollList, questionList] = await Promise.all([
        engagementApi.polls(meetingId),
        engagementApi.questions(meetingId)
      ]);
      setPolls(pollList);
      setQuestions(questionList);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load this panel.");
    }
  }, [meetingId]);

  useEffect(() => {
    void load();
  }, [load]);

  // The broadcasts carry only ids, because what each person may see differs;
  // refetching is what gets this viewer their own correct view.
  useSocketEvent(SOCKET_EVENTS.POLL_CREATED, () => void load());
  useSocketEvent(SOCKET_EVENTS.POLL_UPDATED, () => void load());
  useSocketEvent(SOCKET_EVENTS.QUESTION_CREATED, () => void load());
  useSocketEvent(SOCKET_EVENTS.QUESTION_UPDATED, () => void load());

  async function run(action: () => Promise<unknown>) {
    setError("");
    try {
      await action();
      await load();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "That did not work.");
    }
  }

  return (
    <aside className="engagement-panel">
      <header className="engagement-head">
        <div className="engagement-tabs">
          <button
            type="button"
            className={tab === "polls" ? "active" : ""}
            onClick={() => setTab("polls")}
          >
            <BarChart3 size={14} /> Polls
          </button>
          <button type="button" className={tab === "qa" ? "active" : ""} onClick={() => setTab("qa")}>
            <MessageCircleQuestion size={14} /> Q&amp;A
          </button>
        </div>
        <button type="button" className="ac-icon-btn" onClick={onClose} aria-label="Close panel">
          <X size={16} />
        </button>
      </header>

      {error && <p className="engagement-error">{error}</p>}

      <div className="engagement-body">
        {tab === "polls" ? (
          <>
            {isHost && !composing && (
              <button type="button" className="ac-btn ac-btn-primary ac-btn-sm" onClick={() => setComposing(true)}>
                <Plus size={14} /> New poll
              </button>
            )}
            {isHost && composing && (
              <PollComposer
                onCancel={() => setComposing(false)}
                onCreate={async (input) => {
                  await run(() => engagementApi.createPoll(meetingId, input));
                  setComposing(false);
                }}
              />
            )}

            {polls.length === 0 && !composing && <p className="engagement-empty">No polls yet.</p>}

            {polls.map((poll) => (
              <PollCard
                key={poll.id}
                poll={poll}
                isHost={isHost}
                onVote={(optionId) => run(() => engagementApi.vote(meetingId, poll.id, optionId))}
                onClose={() => run(() => engagementApi.closePoll(meetingId, poll.id))}
              />
            ))}
          </>
        ) : (
          <>
            <QuestionComposer onAsk={(input) => run(() => engagementApi.ask(meetingId, input))} />
            {questions.length === 0 && <p className="engagement-empty">No questions yet.</p>}
            {questions.map((question) => (
              <QuestionCard
                key={question.id}
                question={question}
                isHost={isHost}
                onUpvote={() => run(() => engagementApi.upvote(meetingId, question.id))}
                onAnswer={(answer) => run(() => engagementApi.answer(meetingId, question.id, { answer }))}
                onDismiss={() => run(() => engagementApi.answer(meetingId, question.id, { dismiss: true }))}
              />
            ))}
          </>
        )}
      </div>
    </aside>
  );
}

function PollComposer({
  onCancel,
  onCreate
}: {
  onCancel: () => void;
  onCreate: (input: { question: string; options: string[]; anonymous: boolean }) => Promise<void>;
}) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [anonymous, setAnonymous] = useState(false);
  const [saving, setSaving] = useState(false);

  const usable = question.trim().length >= 3 && options.filter((option) => option.trim()).length >= 2;

  return (
    <form
      className="engagement-card"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!usable || saving) return;
        setSaving(true);
        try {
          await onCreate({
            question: question.trim(),
            options: options.map((option) => option.trim()).filter(Boolean),
            anonymous
          });
        } finally {
          setSaving(false);
        }
      }}
    >
      <input
        className="ac-input"
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        placeholder="Ask something"
        maxLength={300}
        autoFocus
      />
      {options.map((option, index) => (
        <input
          key={index}
          className="ac-input"
          value={option}
          onChange={(event) =>
            setOptions((existing) => existing.map((item, position) => (position === index ? event.target.value : item)))
          }
          placeholder={`Option ${index + 1}`}
          maxLength={160}
        />
      ))}
      {options.length < 10 && (
        <button type="button" className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => setOptions((e) => [...e, ""])}>
          <Plus size={13} /> Add option
        </button>
      )}
      <label className="ac-row" style={{ gap: 8, cursor: "pointer" }}>
        <input type="checkbox" checked={anonymous} onChange={(event) => setAnonymous(event.target.checked)} />
        <span className="ac-small">Anonymous — nobody sees who voted, including you</span>
      </label>
      <div className="ac-row">
        <button type="submit" className="ac-btn ac-btn-primary ac-btn-sm" disabled={!usable || saving}>
          {saving ? "Creating…" : "Start poll"}
        </button>
        <button type="button" className="ac-btn ac-btn-ghost ac-btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function PollCard({
  poll,
  isHost,
  onVote,
  onClose
}: {
  poll: Poll;
  isHost: boolean;
  onVote: (optionId: string) => void;
  onClose: () => void;
}) {
  const open = poll.status === "open";
  const total = poll.totalVotes ?? 0;

  return (
    <div className="engagement-card">
      <div className="ac-row-between">
        <b>{poll.question}</b>
        {!open && <span className="ac-badge">Closed</span>}
      </div>
      {poll.anonymous && <span className="ac-small ac-dim">Anonymous</span>}

      {poll.options.map((option) => {
        const share = option.votes !== null && total > 0 ? Math.round((option.votes / total) * 100) : null;
        const mine = poll.myOptionId === option.id;
        return (
          <button
            key={option.id}
            type="button"
            className={`poll-option${mine ? " chosen" : ""}`}
            onClick={() => open && onVote(option.id)}
            disabled={!open}
          >
            {share !== null && <span className="poll-bar" style={{ width: `${share}%` }} />}
            <span className="poll-option-text">
              {mine && <Check size={13} />}
              {option.text}
            </span>
            {option.votes !== null && <span className="poll-option-count">{share}%</span>}
          </button>
        );
      })}

      <div className="ac-row-between">
        <span className="ac-small ac-dim">
          {poll.totalVotes === null
            ? "Results appear when the poll closes"
            : `${poll.totalVotes} ${poll.totalVotes === 1 ? "vote" : "votes"}`}
        </span>
        {isHost && open && (
          <button type="button" className="ac-btn ac-btn-ghost ac-btn-sm" onClick={onClose}>
            Close poll
          </button>
        )}
      </div>
    </div>
  );
}

function QuestionComposer({ onAsk }: { onAsk: (input: { body: string; anonymous: boolean }) => void }) {
  const [body, setBody] = useState("");
  const [anonymous, setAnonymous] = useState(false);

  return (
    <form
      className="engagement-card"
      onSubmit={(event) => {
        event.preventDefault();
        if (body.trim().length < 2) return;
        onAsk({ body: body.trim(), anonymous });
        setBody("");
      }}
    >
      <input
        className="ac-input"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        placeholder="Ask a question"
        maxLength={1000}
      />
      <div className="ac-row-between">
        <label className="ac-row" style={{ gap: 8, cursor: "pointer" }}>
          <input type="checkbox" checked={anonymous} onChange={(event) => setAnonymous(event.target.checked)} />
          <span className="ac-small">Ask anonymously</span>
        </label>
        <button type="submit" className="ac-btn ac-btn-primary ac-btn-sm" disabled={body.trim().length < 2}>
          Ask
        </button>
      </div>
    </form>
  );
}

function QuestionCard({
  question,
  isHost,
  onUpvote,
  onAnswer,
  onDismiss
}: {
  question: MeetingQuestion;
  isHost: boolean;
  onUpvote: () => void;
  onAnswer: (answer: string) => void;
  onDismiss: () => void;
}) {
  const [answer, setAnswer] = useState("");
  const [answering, setAnswering] = useState(false);

  return (
    <div className={`engagement-card${question.dismissed ? " dismissed" : ""}`}>
      <div className="ac-row" style={{ alignItems: "flex-start", gap: 10 }}>
        <button
          type="button"
          className={`upvote${question.upvotedByMe ? " on" : ""}`}
          onClick={onUpvote}
          aria-label="Upvote"
        >
          <ChevronUp size={14} />
          <span>{question.upvotes}</span>
        </button>
        <div className="ac-grow">
          <p style={{ margin: 0, lineHeight: 1.55 }}>{question.body}</p>
          <span className="ac-small ac-dim">
            {question.anonymous ? "Anonymous" : (question.asker?.fullName ?? "Someone")}
            {question.askedByMe && " · you"}
          </span>
        </div>
      </div>

      {question.answer && (
        <div className="question-answer">
          <b className="ac-small">Answered</b>
          <p style={{ margin: "4px 0 0", lineHeight: 1.55 }}>{question.answer}</p>
        </div>
      )}

      {isHost && !question.answer && !question.dismissed && (
        answering ? (
          <form
            className="ac-row"
            onSubmit={(event) => {
              event.preventDefault();
              if (!answer.trim()) return;
              onAnswer(answer.trim());
              setAnswer("");
              setAnswering(false);
            }}
          >
            <input
              className="ac-input"
              value={answer}
              onChange={(event) => setAnswer(event.target.value)}
              placeholder="Write an answer"
              autoFocus
            />
            <button type="submit" className="ac-btn ac-btn-primary ac-btn-sm" disabled={!answer.trim()}>
              Post
            </button>
          </form>
        ) : (
          <div className="ac-row">
            <button type="button" className="ac-btn ac-btn-outline ac-btn-sm" onClick={() => setAnswering(true)}>
              Answer
            </button>
            <button type="button" className="ac-btn ac-btn-ghost ac-btn-sm" onClick={onDismiss}>
              Dismiss
            </button>
          </div>
        )
      )}
    </div>
  );
}
