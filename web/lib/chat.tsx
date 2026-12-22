'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_URL, api, session } from './api';
import { useAuth } from './auth';
import type { ChatMessage } from './types';

type MessageListener = (message: ChatMessage) => void;
export interface ReadEvent {
  conversationId: string;
  readerId: string;
  readAt: string;
}
type ReadListener = (event: ReadEvent) => void;

interface ChatContextValue {
  unread: number;
  refreshUnread(): Promise<void>;
  // Subscribe to live messages. Returns the function that unsubscribes.
  onMessage(listener: MessageListener): () => void;
  // Subscribe to "seen" events: the other person read my messages.
  onRead(listener: ReadListener): () => void;
  // Called after the socket reconnects, so a page can reload what it may have missed.
  onReconnect(listener: () => void): () => void;
  send(conversationId: string, body: string): Promise<ChatMessage>;
}

const ChatContext = createContext<ChatContextValue | null>(null);

interface SendAck {
  ok: boolean;
  message?: ChatMessage;
  error?: string;
}

// Errors that mean "the socket cannot be used right now", so the message is sent over HTTP instead.
const SOCKET_UNUSABLE = new Set(['UNAUTHORIZED', 'TOKEN_EXPIRED']);

export function ChatProvider({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth();
  const [unread, setUnread] = useState(0);
  const socketRef = useRef<Socket | null>(null);
  const readyRef = useRef(false); // the server confirmed our token ("chat:ready")
  const messageListeners = useRef(new Set<MessageListener>());
  const readListeners = useRef(new Set<ReadListener>());
  const reconnectListeners = useRef(new Set<() => void>());
  const userId = user?.id;
  const chatRole = user?.role === 'CUSTOMER' || user?.role === 'PROVIDER';

  const refreshUnread = useCallback(async () => {
    try {
      const { count } = await api.get<{ count: number }>('/chat/unread');
      setUnread(count);
    } catch {
      /* not logged in or API asleep: keep the last number */
    }
  }, []);

  useEffect(() => {
    // Admins have no conversations, so they do not open a socket.
    if (!ready || !userId || !chatRole) {
      setUnread(0);
      return;
    }
    void refreshUnread();

    // The access token lives 15 minutes, and the server closes the socket when it runs out.
    // The auth callback reads the newest token on every (re)connect.
    const socket = io(`${API_URL}/chat`, {
      transports: ['websocket'],
      auth: (cb) => cb({ token: session.accessToken() ?? '' }),
    });
    socketRef.current = socket;
    let firstConnect = true;
    let lastRetry = 0;

    socket.on('chat:ready', () => {
      readyRef.current = true;
      if (!firstConnect) reconnectListeners.current.forEach((fn) => fn());
      firstConnect = false;
      void refreshUnread();
    });
    socket.on('disconnect', () => {
      readyRef.current = false;
      // The server closes the socket when the token expires or is invalid, and then the library does not
      // retry by itself. Refresh the token (any authenticated call does it) and connect again,
      // at most once every 5 seconds so a really invalid session cannot loop.
      if (Date.now() - lastRetry < 5000) return;
      lastRetry = Date.now();
      setTimeout(() => {
        void api
          .get('/chat/unread')
          .then(() => {
            if (socketRef.current === socket && !socket.connected) socket.connect();
          })
          .catch(() => undefined);
      }, 500);
    });
    socket.on('message:new', (message: ChatMessage) => {
      messageListeners.current.forEach((fn) => fn(message));
      if (message.senderId !== userId) void refreshUnread();
    });

    socket.on('messages:read', (event: ReadEvent) => {
      readListeners.current.forEach((fn) => fn(event));
    });

    return () => {
      readyRef.current = false;
      socketRef.current = null;
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [ready, userId, chatRole, refreshUnread]);

  const send = useCallback(async (conversationId: string, body: string) => {
    const socket = socketRef.current;
    if (socket && socket.connected && readyRef.current) {
      try {
        const ack = (await socket.timeout(8000).emitWithAck('message:send', { conversationId, body })) as SendAck;
        if (ack.ok && ack.message) return ack.message;
        if (!ack.error || !SOCKET_UNUSABLE.has(ack.error)) throw new Error(ack.error ?? 'Could not send the message');
      } catch (err) {
        // A real error from the server (too long, too fast...) is shown to the person.
        // A timeout or a closed socket falls through to HTTP below.
        const message = (err as Error).message;
        if (!/timed out|operation has timed out|socket/i.test(message)) throw err;
      }
    }
    return api.post<ChatMessage>(`/chat/conversations/${conversationId}/messages`, { body });
  }, []);

  // Stable identities: pages put these in effect dependencies, so they must not change when `unread` does.
  const onMessage = useCallback((fn: MessageListener) => {
    messageListeners.current.add(fn);
    return () => {
      messageListeners.current.delete(fn);
    };
  }, []);
  const onRead = useCallback((fn: ReadListener) => {
    readListeners.current.add(fn);
    return () => {
      readListeners.current.delete(fn);
    };
  }, []);
  const onReconnect = useCallback((fn: () => void) => {
    reconnectListeners.current.add(fn);
    return () => {
      reconnectListeners.current.delete(fn);
    };
  }, []);

  const value = useMemo<ChatContextValue>(
    () => ({ unread, refreshUnread, onMessage, onRead, onReconnect, send }),
    [unread, refreshUnread, onMessage, onRead, onReconnect, send],
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChat must be used inside ChatProvider');
  return ctx;
}
