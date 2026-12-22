'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useChat } from '@/lib/chat';
import { useI18n } from '@/lib/i18n';
import type { ChatMessage, Conversation, MessagesPage } from '@/lib/types';

const MAX_LENGTH = 2000;

// Adds messages to a list without duplicates (a message can arrive by socket and by HTTP), oldest first.
function merge(list: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

function when(iso: string, locale: string) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// One tick = delivered, two ticks = the other person has read it.
function Ticks({ seen, label }: { seen: boolean; label: string }) {
  return (
    <span className={`ticks${seen ? ' seen' : ''}`} role="img" aria-label={label} title={label}>
      {seen ? '✓✓' : '✓'}
    </span>
  );
}

export default function MessagesPage() {
  const { user, ready } = useAuth();
  const { t, locale } = useI18n();
  const { refreshUnread, onMessage, onRead, onReconnect, send } = useChat();
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<string | null>(null);
  activeRef.current = activeId;
  const conversationsRef = useRef<Conversation[] | null>(null);
  conversationsRef.current = conversations;

  const loadConversations = useCallback(async () => {
    try {
      const list = await api.get<Conversation[]>('/chat/conversations');
      setConversations(list);
      return list;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }, []);

  const markRead = useCallback(
    async (id: string) => {
      try {
        await api.patch(`/chat/conversations/${id}/read`);
        setConversations((list) => list?.map((c) => (c.id === id ? { ...c, unreadCount: 0 } : c)) ?? list);
        void refreshUnread();
      } catch {
        /* not critical */
      }
    },
    [refreshUnread],
  );

  const loadThread = useCallback(
    async (id: string) => {
      try {
        const page = await api.get<MessagesPage>(`/chat/conversations/${id}/messages?limit=50`);
        if (activeRef.current !== id) return;
        setMessages((current) => merge(current.filter((m) => m.conversationId === id), page.items));
        setHasMore(page.hasMore);
        void markRead(id);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [markRead],
  );

  // First load: the list, and the conversation named in ?c= (set by the "Message" buttons) or the latest one.
  useEffect(() => {
    if (!ready || !user) return;
    void loadConversations().then((list) => {
      if (!list) return;
      const wanted = new URLSearchParams(window.location.search).get('c');
      const initial = list.find((c) => c.id === wanted) ?? list[0];
      if (initial) setActiveId(initial.id);
    });
  }, [ready, user, loadConversations]);

  useEffect(() => {
    setMessages([]);
    setHasMore(false);
    setError('');
    if (activeId) void loadThread(activeId);
  }, [activeId, loadThread]);

  // Live messages.
  useEffect(() => {
    if (!user) return;
    const offMessage = onMessage((m) => {
      const isActive = m.conversationId === activeRef.current;
      if (isActive) {
        setMessages((current) => merge(current, [m]));
        if (m.senderId !== user.id) void markRead(m.conversationId);
      }
      if (!conversationsRef.current?.some((c) => c.id === m.conversationId)) {
        void loadConversations(); // a customer just wrote for the first time
        return;
      }
      setConversations((list) =>
        (list ?? [])
          .map((c) =>
            c.id === m.conversationId
              ? {
                  ...c,
                  lastMessage: m,
                  lastMessageAt: m.createdAt,
                  unreadCount: !isActive && m.senderId !== user.id ? c.unreadCount + 1 : c.unreadCount,
                }
              : c,
          )
          .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt)),
      );
    });
    // The other person opened the conversation: mark my messages in it as seen.
    const offRead = onRead((e) => {
      const mark = (m: ChatMessage) =>
        m.senderId !== e.readerId && !m.readAt && m.createdAt <= e.readAt ? { ...m, readAt: e.readAt } : m;
      setMessages((current) => current.map(mark));
      setConversations((list) =>
        list?.map((c) =>
          c.id === e.conversationId && c.lastMessage ? { ...c, lastMessage: mark(c.lastMessage) } : c,
        ) ?? list,
      );
    });
    const offReconnect = onReconnect(() => {
      void loadConversations();
      if (activeRef.current) void loadThread(activeRef.current);
    });
    return () => {
      offMessage();
      offRead();
      offReconnect();
    };
  }, [user, onMessage, onRead, onReconnect, markRead, loadConversations, loadThread]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, activeId]);

  async function loadOlder() {
    if (!activeId || messages.length === 0) return;
    try {
      const page = await api.get<MessagesPage>(
        `/chat/conversations/${activeId}/messages?limit=50&before=${messages[0].id}`,
      );
      setMessages((current) => merge(current, page.items));
      setHasMore(page.hasMore);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!activeId || !body || sending) return;
    setSending(true);
    setError('');
    try {
      const saved = await send(activeId, body);
      setMessages((current) => merge(current, [saved]));
      setText('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  }

  if (!ready) return null;
  if (!user) {
    return (
      <p>
        {t('chat.loginPre')}<Link href="/login">{t('chat.loginLink')}</Link>{t('chat.loginPost')}
      </p>
    );
  }
  if (user.role === 'ADMIN') return <p className="muted">{t('chat.admin')}</p>;

  const active = conversations?.find((c) => c.id === activeId) ?? null;

  return (
    <>
      <h1>{t('chat.title')}</h1>
      {conversations && conversations.length === 0 && (
        <p className="muted">
          {user.role === 'CUSTOMER' ? (
            <>
              {t('chat.emptyCustomer1')}<Link href="/">{t('chat.emptyCustomer2')}</Link>{t('chat.emptyCustomer3')}
            </>
          ) : (
            t('chat.emptyProvider')
          )}
        </p>
      )}
      {conversations && conversations.length > 0 && (
        <div className="chat-layout">
          <aside className="chat-list">
            {conversations.map((c) => (
              <button
                key={c.id}
                className={`chat-item ${c.id === activeId ? 'active' : ''}`}
                onClick={() => setActiveId(c.id)}
              >
                <span className="row" style={{ gap: 8 }}>
                  <strong>{c.otherName}</strong>
                  {c.unreadCount > 0 && <span className="count-badge">{c.unreadCount}</span>}
                </span>
                <span className="muted chat-preview">
                  {c.lastMessage && c.lastMessage.senderId === user.id && (
                    <Ticks seen={!!c.lastMessage.readAt} label={c.lastMessage.readAt ? t('chat.seen') : t('chat.sent')} />
                  )}
                  {c.lastMessage ? c.lastMessage.body : t('chat.noMessagesYet')}
                </span>
              </button>
            ))}
          </aside>

          <section className="chat-thread">
            {active && (
              <>
                <div className="chat-head">
                  <strong>{active.otherName}</strong>
                </div>
                <div className="chat-messages">
                  {hasMore && (
                    <button className="secondary" onClick={() => void loadOlder()}>
                      {t('chat.older')}
                    </button>
                  )}
                  {messages.length === 0 && <p className="muted">{t('chat.hello')}</p>}
                  {messages.map((m) => (
                    <div key={m.id} className={`bubble ${m.senderId === user.id ? 'mine' : 'theirs'}`}>
                      <div className="bubble-body">{m.body}</div>
                      <div className="bubble-time">
                        {when(m.createdAt, locale)}
                        {m.senderId === user.id && (
                          <>
                            {' '}
                            <Ticks seen={!!m.readAt} label={m.readAt ? t('chat.seen') : t('chat.sent')} />
                            {m.readAt && <span className="seen-label"> {t('chat.seen')}</span>}
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                  <div ref={bottomRef} />
                </div>
                <form className="chat-form" onSubmit={(e) => void submit(e)}>
                  <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={onKeyDown}
                    maxLength={MAX_LENGTH}
                    rows={2}
                    placeholder={t('chat.placeholder')}
                    aria-label={t('chat.aria')}
                  />
                  <button disabled={sending || text.trim().length === 0}>{sending ? t('chat.sending') : t('chat.send')}</button>
                </form>
              </>
            )}
          </section>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </>
  );
}
