import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Hash,
  MessageSquarePlus,
  Pencil,
  Paperclip,
  Send,
  Smile,
  Trash2,
  Users
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useWorkspace } from "../../contexts/WorkspaceContext";
import {
  channelApi,
  conversationApi,
  fileApi,
  messageApi,
  userApi,
  type Channel,
  type ConversationSummary,
  type Message,
  type PublicUser
} from "../../api/index.js";
import { useSocketEvent } from "../../hooks/useSocketEvent.js";
import { SOCKET_EVENTS, emitTyping, joinRoom, leaveRoom, markRead } from "../../lib/socket.js";
import { Alert, Avatar, EmptyState, LoadingBlock, Modal, RelativeTime, formatBytes } from "../../components/ui/index.js";

type Target = { kind: "channel"; id: string; name: string } | { kind: "conversation"; id: string; name: string };

const QUICK_REACTIONS = ["👍", "🎉", "👀", "❤️", "✅"];

/**
 * Chat: direct conversations, group conversations and channels in one place.
 *
 * Messages are loaded from and persisted to MongoDB; Socket.IO only carries
 * updates. That ordering matters — a dropped socket never costs a message, and
 * reloading the page shows the same history.
 */
export default function ChatPage() {
  const { user } = useAuth();
  const { current } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [target, setTarget] = useState<Target | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [typingNames, setTypingNames] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [people, setPeople] = useState<PublicUser[]>([]);
  const [peopleQuery, setPeopleQuery] = useState("");
  const [uploading, setUploading] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const typingTimer = useRef<number | null>(null);

  const loadSidebar = useCallback(async () => {
    if (!current) {
      setLoadingList(false);
      return;
    }
    setLoadingList(true);
    try {
      const [conversationList, channelList] = await Promise.all([
        conversationApi.list(current.id),
        channelApi.list(current.id)
      ]);
      setConversations(conversationList);
      setChannels(channelList.filter((channel) => channel.isMember));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load your conversations.");
    } finally {
      setLoadingList(false);
    }
  }, [current]);

  useEffect(() => {
    void loadSidebar();
  }, [loadSidebar]);

  // The URL carries the open thread, so a link to a conversation works.
  useEffect(() => {
    const channelId = searchParams.get("channel");
    const conversationId = searchParams.get("conversation");

    if (channelId) {
      const channel = channels.find((item) => item.id === channelId);
      setTarget({ kind: "channel", id: channelId, name: channel?.name ?? "channel" });
      return;
    }
    if (conversationId) {
      const conversation = conversations.find((item) => item.id === conversationId);
      setTarget({ kind: "conversation", id: conversationId, name: conversation?.name ?? "Direct message" });
      return;
    }
    if (!target && conversations.length) {
      setTarget({ kind: "conversation", id: conversations[0].id, name: conversations[0].name });
    } else if (!target && channels.length) {
      setTarget({ kind: "channel", id: channels[0].id, name: channels[0].name });
    }
  }, [searchParams, channels, conversations, target]);

  const loadThread = useCallback(async () => {
    if (!target) return;
    setLoadingThread(true);
    setError("");
    try {
      const page =
        target.kind === "channel"
          ? await messageApi.listChannel(target.id)
          : await messageApi.listConversation(target.id);
      setMessages(page.items);
      if (page.newestId) markRead(target.kind, target.id, page.newestId);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load these messages.");
    } finally {
      setLoadingThread(false);
    }
  }, [target]);

  useEffect(() => {
    void loadThread();
  }, [loadThread]);

  useEffect(() => {
    if (!target) return;
    joinRoom(target.kind, target.id);
    return () => leaveRoom(target.kind, target.id);
  }, [target]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  useSocketEvent<{ message: Message }>(SOCKET_EVENTS.MESSAGE_NEW, (payload) => {
    const message = payload.message;
    const belongs =
      target &&
      ((target.kind === "channel" && message.channelId === target.id) ||
        (target.kind === "conversation" && message.conversationId === target.id));

    if (!belongs) {
      void loadSidebar();
      return;
    }
    // Thread replies live in the thread view, not the main timeline.
    if (message.parentMessageId) return;

    setMessages((existing) => (existing.some((item) => item.id === message.id) ? existing : [...existing, message]));
    if (target) markRead(target.kind, target.id, message.id);
  });

  useSocketEvent<{ message: Message }>(SOCKET_EVENTS.MESSAGE_UPDATED, (payload) => {
    setMessages((existing) => existing.map((item) => (item.id === payload.message.id ? payload.message : item)));
  });

  useSocketEvent<{ messageId: string }>(SOCKET_EVENTS.MESSAGE_DELETED, (payload) => {
    setMessages((existing) =>
      existing.map((item) => (item.id === payload.messageId ? { ...item, deleted: true, body: "", attachments: [] } : item))
    );
  });

  useSocketEvent<{ messageId: string; reactions: Message["reactions"] }>(
    SOCKET_EVENTS.MESSAGE_REACTION,
    (payload) => {
      setMessages((existing) =>
        existing.map((item) => (item.id === payload.messageId ? { ...item, reactions: payload.reactions } : item))
      );
    }
  );

  useSocketEvent<{ scope: string; id: string; userId: string; fullName?: string; typing: boolean }>(
    SOCKET_EVENTS.TYPING,
    (payload) => {
      if (!target || payload.id !== target.id || payload.userId === user?.id) return;
      const name = payload.fullName ?? "Someone";
      setTypingNames((existing) => {
        if (payload.typing) return existing.includes(name) ? existing : [...existing, name];
        return existing.filter((item) => item !== name);
      });
      // Clear a stale indicator if the stop event never arrives.
      if (payload.typing) {
        window.setTimeout(() => setTypingNames((existing) => existing.filter((item) => item !== name)), 6000);
      }
    }
  );

  function onDraftChange(value: string) {
    setDraft(value);
    if (!target) return;
    emitTyping(target.kind, target.id, true);
    if (typingTimer.current) window.clearTimeout(typingTimer.current);
    typingTimer.current = window.setTimeout(() => {
      if (target) emitTyping(target.kind, target.id, false);
    }, 2000);
  }

  async function send(event: React.FormEvent) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || !target || sending) return;

    setSending(true);
    setError("");
    try {
      const message =
        target.kind === "channel"
          ? await messageApi.sendToChannel(target.id, { body })
          : await messageApi.sendToConversation(target.id, { body });

      // The socket echo is filtered by id, so adding it here is not a duplicate.
      setMessages((existing) => (existing.some((item) => item.id === message.id) ? existing : [...existing, message]));
      setDraft("");
      emitTyping(target.kind, target.id, false);
      void loadSidebar();
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Could not send that message.");
    } finally {
      setSending(false);
    }
  }

  async function attach(file: File) {
    if (!current || !target) return;
    setUploading(true);
    setError("");
    try {
      const asset = await fileApi.upload(current.id, file,
        target.kind === "channel" ? { channelId: target.id } : { conversationId: target.id }
      );
      const message =
        target.kind === "channel"
          ? await messageApi.sendToChannel(target.id, { body: draft.trim(), attachments: [{ fileId: asset.id }] })
          : await messageApi.sendToConversation(target.id, { body: draft.trim(), attachments: [{ fileId: asset.id }] });
      setMessages((existing) => [...existing, message]);
      setDraft("");
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Could not attach that file.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function react(messageId: string, emoji: string) {
    try {
      const result = await messageApi.react(messageId, emoji);
      setMessages((existing) =>
        existing.map((item) => (item.id === messageId ? { ...item, reactions: result.reactions } : item))
      );
    } catch {
      // The reaction simply does not appear.
    }
  }

  async function saveEdit(messageId: string) {
    const body = editDraft.trim();
    if (!body) return;
    try {
      const updated = await messageApi.edit(messageId, body);
      setMessages((existing) => existing.map((item) => (item.id === messageId ? updated : item)));
      setEditingId(null);
    } catch (editError) {
      setError(editError instanceof Error ? editError.message : "Could not edit that message.");
    }
  }

  async function remove(messageId: string) {
    try {
      await messageApi.remove(messageId);
      setMessages((existing) =>
        existing.map((item) => (item.id === messageId ? { ...item, deleted: true, body: "", attachments: [] } : item))
      );
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Could not delete that message.");
    }
  }

  async function searchPeople(query: string) {
    setPeopleQuery(query);
    if (!current || query.trim().length < 1) {
      setPeople([]);
      return;
    }
    try {
      setPeople((await userApi.search(query.trim(), current.id)).filter((person) => person.id !== user?.id));
    } catch {
      setPeople([]);
    }
  }

  async function startDirect(personId: string) {
    if (!current) return;
    try {
      const result = await conversationApi.create(current.id, { type: "direct", participantIds: [personId] });
      setNewChatOpen(false);
      setPeopleQuery("");
      setPeople([]);
      await loadSidebar();
      setSearchParams({ conversation: result.id });
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not start that conversation.");
    }
  }

  const grouped = useMemo(() => groupByDay(messages), [messages]);

  if (!current) {
    return (
      <div className="ac-page">
        <EmptyState icon={<Users size={20} />} title="Pick a workspace first" />
      </div>
    );
  }

  return (
    <div className={`ac-chat${target ? "" : " show-list"}`}>
      <aside className="ac-chat-list">
        <div className="ac-chat-list-head">
          <div className="ac-row-between">
            <b>Chat</b>
            <button
              type="button"
              className="ac-icon-btn"
              onClick={() => setNewChatOpen(true)}
              aria-label="Start a new conversation"
            >
              <MessageSquarePlus size={16} />
            </button>
          </div>
        </div>

        <div className="ac-chat-list-body">
          {loadingList ? (
            <div style={{ padding: 16 }}>
              <LoadingBlock rows={4} />
            </div>
          ) : (
            <>
              {conversations.length > 0 && <div className="ac-nav-group-label">Direct messages</div>}
              {conversations.map((conversation) => (
                <button
                  key={conversation.id}
                  type="button"
                  className={`ac-chat-item${target?.kind === "conversation" && target.id === conversation.id ? " is-active" : ""}`}
                  onClick={() => setSearchParams({ conversation: conversation.id })}
                >
                  <Avatar
                    name={conversation.name}
                    src={conversation.imageUrl || undefined}
                    size="sm"
                    presence={
                      conversation.type === "direct"
                        ? conversation.participants.find((person) => person.id === conversation.otherUserId)?.isOnline
                          ? "online"
                          : "offline"
                        : undefined
                    }
                  />
                  <span className="ac-chat-item-meta">
                    <b>{conversation.name}</b>
                    <span>{conversation.lastMessagePreview || "No messages yet"}</span>
                  </span>
                  {conversation.unreadCount > 0 && <span className="ac-nav-count">{conversation.unreadCount}</span>}
                </button>
              ))}

              {channels.length > 0 && <div className="ac-nav-group-label">Channels</div>}
              {channels.map((channel) => (
                <button
                  key={channel.id}
                  type="button"
                  className={`ac-chat-item${target?.kind === "channel" && target.id === channel.id ? " is-active" : ""}`}
                  onClick={() => setSearchParams({ channel: channel.id })}
                >
                  <Hash size={16} className="ac-dim" />
                  <span className="ac-chat-item-meta">
                    <b>{channel.name}</b>
                    <span>{channel.topic || `${channel.messageCount} messages`}</span>
                  </span>
                  {(channel.unreadCount ?? 0) > 0 && <span className="ac-nav-count">{channel.unreadCount}</span>}
                </button>
              ))}

              {!conversations.length && !channels.length && (
                <EmptyState
                  title="No conversations yet"
                  description="Start a direct message, or join a channel from the Channels page."
                />
              )}
            </>
          )}
        </div>
      </aside>

      <section className="ac-thread">
        {!target ? (
          <EmptyState title="Pick a conversation" description="Choose a direct message or channel on the left." />
        ) : (
          <>
            <header className="ac-thread-head">
              <button
                type="button"
                className="ac-icon-btn ac-mobile-only"
                onClick={() => setTarget(null)}
                aria-label="Back to conversations"
              >
                <ArrowLeft size={17} />
              </button>
              {target.kind === "channel" ? <Hash size={17} className="ac-dim" /> : <Avatar name={target.name} size="sm" />}
              <div className="ac-grow">
                <b>{target.name}</b>
              </div>
            </header>

            <div className="ac-thread-body ac-scroll">
              {loadingThread ? (
                <LoadingBlock rows={4} />
              ) : messages.length === 0 ? (
                <EmptyState
                  title="No messages yet"
                  description={
                    target.kind === "channel"
                      ? "Be the first to post in this channel."
                      : "Say hello — messages are saved and searchable."
                  }
                />
              ) : (
                grouped.map(([day, dayMessages]) => (
                  <div key={day}>
                    <div className="ac-small ac-dim" style={{ textAlign: "center", margin: "8px 0 16px" }}>
                      {day}
                    </div>
                    <div className="ac-col">
                      {dayMessages.map((message) => {
                        const mine = message.sender?.id === user?.id;
                        return (
                          <article key={message.id} className="ac-message">
                            <Avatar name={message.sender?.fullName ?? "?"} src={message.sender?.avatarUrl} size="sm" />
                            <div className="ac-message-body">
                              <div className="ac-row-between">
                                <div className="ac-message-head">
                                  <b>{message.sender?.fullName ?? "Unknown"}</b>
                                  <RelativeTime value={message.createdAt} />
                                  {message.edited && <span className="ac-small ac-dim">(edited)</span>}
                                </div>
                                {!message.deleted && (
                                  <div className="ac-message-actions">
                                    {QUICK_REACTIONS.slice(0, 3).map((emoji) => (
                                      <button
                                        key={emoji}
                                        type="button"
                                        className="ac-icon-btn"
                                        style={{ width: 26, height: 26 }}
                                        onClick={() => void react(message.id, emoji)}
                                        aria-label={`React with ${emoji}`}
                                      >
                                        {emoji}
                                      </button>
                                    ))}
                                    {mine && (
                                      <>
                                        <button
                                          type="button"
                                          className="ac-icon-btn"
                                          style={{ width: 26, height: 26 }}
                                          onClick={() => {
                                            setEditingId(message.id);
                                            setEditDraft(message.body);
                                          }}
                                          aria-label="Edit message"
                                        >
                                          <Pencil size={13} />
                                        </button>
                                        <button
                                          type="button"
                                          className="ac-icon-btn"
                                          style={{ width: 26, height: 26 }}
                                          onClick={() => void remove(message.id)}
                                          aria-label="Delete message"
                                        >
                                          <Trash2 size={13} />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                )}
                              </div>

                              {message.deleted ? (
                                <p className="ac-message-text ac-message-deleted">This message was deleted.</p>
                              ) : editingId === message.id ? (
                                <form
                                  className="ac-row"
                                  style={{ marginTop: 6 }}
                                  onSubmit={(event) => {
                                    event.preventDefault();
                                    void saveEdit(message.id);
                                  }}
                                >
                                  <input
                                    className="ac-input"
                                    value={editDraft}
                                    onChange={(event) => setEditDraft(event.target.value)}
                                    autoFocus
                                  />
                                  <button type="submit" className="ac-btn ac-btn-primary ac-btn-sm">
                                    Save
                                  </button>
                                  <button type="button" className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => setEditingId(null)}>
                                    Cancel
                                  </button>
                                </form>
                              ) : (
                                <>
                                  {message.body && <p className="ac-message-text">{message.body}</p>}
                                  {message.attachments.map((attachment) => (
                                    <a
                                      key={attachment.url}
                                      className="ac-attachment"
                                      href={attachment.url}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      <Paperclip size={13} />
                                      {attachment.name}
                                      <span className="ac-dim">{formatBytes(attachment.size)}</span>
                                    </a>
                                  ))}
                                </>
                              )}

                              {message.reactions.length > 0 && (
                                <div className="ac-reactions">
                                  {message.reactions.map((reaction) => (
                                    <button
                                      key={reaction.emoji}
                                      type="button"
                                      className={`ac-reaction${user && reaction.users.includes(user.id) ? " is-mine" : ""}`}
                                      onClick={() => void react(message.id, reaction.emoji)}
                                    >
                                      {reaction.emoji} {reaction.count}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
              <div ref={bottomRef} />
            </div>

            <div className="ac-composer">
              {error && <Alert tone="danger" onDismiss={() => setError("")}>{error}</Alert>}
              <div className="ac-typing">
                {typingNames.length === 1
                  ? `${typingNames[0]} is typing…`
                  : typingNames.length > 1
                    ? `${typingNames.length} people are typing…`
                    : ""}
              </div>
              <form className="ac-composer-row" onSubmit={send}>
                <input
                  ref={fileInputRef}
                  type="file"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void attach(file);
                  }}
                />
                <button
                  type="button"
                  className="ac-icon-btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  aria-label="Attach a file"
                  title="Attach a file"
                >
                  <Paperclip size={17} />
                </button>
                <textarea
                  className="ac-textarea"
                  style={{ minHeight: 44, maxHeight: 160 }}
                  rows={1}
                  value={draft}
                  onChange={(event) => onDraftChange(event.target.value)}
                  onKeyDown={(event) => {
                    // Enter sends; Shift+Enter makes a new line.
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void send(event as unknown as React.FormEvent);
                    }
                  }}
                  placeholder={target.kind === "channel" ? `Message #${target.name}` : `Message ${target.name}`}
                  aria-label="Message"
                />
                <button type="submit" className="ac-btn ac-btn-primary" disabled={!draft.trim() || sending}>
                  <Send size={15} />
                </button>
              </form>
              {uploading && <span className="ac-small ac-dim">Uploading…</span>}
            </div>
          </>
        )}
      </section>

      <Modal open={newChatOpen} title="New conversation" onClose={() => setNewChatOpen(false)}>
        <input
          className="ac-input"
          value={peopleQuery}
          onChange={(event) => void searchPeople(event.target.value)}
          placeholder="Search people in this workspace"
          autoFocus
        />
        <div className="ac-list">
          {people.map((person) => (
            <button
              key={person.id}
              type="button"
              className="ac-list-row ac-list-row-interactive"
              onClick={() => void startDirect(person.id)}
            >
              <Avatar name={person.fullName} src={person.avatarUrl} size="sm" presence={person.isOnline ? "online" : "offline"} />
              <div className="ac-grow">
                <b>{person.fullName}</b>
                <div className="ac-small ac-dim">{person.email}</div>
              </div>
            </button>
          ))}
          {peopleQuery.trim() && people.length === 0 && (
            <p className="ac-small ac-dim">Nobody in this workspace matches that.</p>
          )}
        </div>
      </Modal>
    </div>
  );
}

/** Groups a timeline by calendar day for the date separators. */
function groupByDay(messages: Message[]): [string, Message[]][] {
  const buckets = new Map<string, Message[]>();
  for (const message of messages) {
    const date = new Date(message.createdAt);
    const key = date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    const bucket = buckets.get(key) ?? [];
    bucket.push(message);
    buckets.set(key, bucket);
  }
  return [...buckets.entries()];
}
