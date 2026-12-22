import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Role } from '@prisma/client';
import { Namespace, Socket } from 'socket.io';
import { AuthUser } from '../common/decorators';
import { ChatService, MessageView } from './chat.service';

interface SocketData {
  user?: AuthUser;
  expiresAt?: number; // ms since epoch, from the access token
}

export const userRoom = (userId: string) => `user:${userId}`;

// Real-time layer. The browser connects with its access token, joins a private room named after its user id,
// and receives `message:new` whenever a message is sent to or by that user (from the socket or the REST API).
@WebSocketGateway({ namespace: '/chat' })
export class ChatGateway implements OnGatewayConnection {
  @WebSocketServer()
  server!: Namespace;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly chat: ChatService,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const token = (client.handshake.auth as { token?: unknown } | undefined)?.token;
      if (typeof token !== 'string' || token.length === 0) throw new Error('missing token');
      const payload = await this.jwt.verifyAsync<{ sub: string; role: Role; exp: number }>(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });
      if (payload.role !== Role.CUSTOMER && payload.role !== Role.PROVIDER) throw new Error('role not allowed');
      const data = client.data as SocketData;
      data.user = { id: payload.sub, role: payload.role };
      data.expiresAt = payload.exp * 1000;
      await client.join(userRoom(payload.sub));
      // A connection must not outlive the access token it was opened with. The browser then reconnects
      // with a fresh token (see web/lib/chat.tsx).
      const timer = setTimeout(() => client.disconnect(true), Math.max(payload.exp * 1000 - Date.now(), 0));
      client.once('disconnect', () => clearTimeout(timer));
      // The browser waits for this before it starts sending over the socket.
      client.emit('chat:ready');
    } catch {
      // The client gets a clear reason, then the connection is closed.
      client.emit('chat:error', { code: 'UNAUTHORIZED', message: 'Invalid or expired token' });
      client.disconnect(true);
    }
  }

  @SubscribeMessage('message:send')
  async onSend(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { conversationId?: unknown; body?: unknown },
  ) {
    const data = client.data as SocketData;
    if (!data.user) return { ok: false, error: 'UNAUTHORIZED' };
    // The token was valid when the socket opened; refuse to keep sending after it expired.
    if (data.expiresAt !== undefined && Date.now() > data.expiresAt) {
      return { ok: false, error: 'TOKEN_EXPIRED' };
    }
    if (typeof payload?.conversationId !== 'string') return { ok: false, error: 'conversationId is required' };
    try {
      const { message, recipients } = await this.chat.send(data.user, payload.conversationId, payload.body);
      this.publish(message, recipients);
      return { ok: true, message };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  // Tells the sender's devices that the other person read their messages ("seen").
  publishRead(event: { conversationId: string; readerId: string; readAt: string }, senderUserId: string) {
    if (!this.server) return;
    this.server.to(userRoom(senderUserId)).emit('messages:read', event);
  }

  // Sends one message to every device of both participants (including the sender's other tabs).
  publish(message: MessageView, recipients: string[]) {
    if (!this.server) return; // gateway not started (for example in unit tests)
    let target = this.server.to(userRoom(recipients[0]));
    for (const id of recipients.slice(1)) target = target.to(userRoom(id));
    target.emit('message:new', message);
  }
}
