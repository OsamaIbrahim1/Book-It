import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../common/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_MESSAGE_LENGTH } from './dto/chat.dto';

export const MAX_MESSAGES_PER_MINUTE = 20;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MESSAGE_SELECT = {
  id: true,
  conversationId: true,
  senderId: true,
  body: true,
  createdAt: true,
  readAt: true,
} satisfies Prisma.MessageSelect;

type MessageRow = Prisma.MessageGetPayload<{ select: typeof MESSAGE_SELECT }>;

export interface MessageView {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: string;
  readAt: string | null;
}

export function toMessageView(m: MessageRow): MessageView {
  return {
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    body: m.body,
    createdAt: m.createdAt.toISOString(),
    readAt: m.readAt ? m.readAt.toISOString() : null,
  };
}

// Conversations the user takes part in: as the customer, or as the owner of the provider profile.
function participantWhere(userId: string): Prisma.ConversationWhereInput {
  return { OR: [{ customerId: userId }, { provider: { userId } }] };
}

@Injectable()
export class ChatService {
  // Sliding one-minute window per user. In memory is enough for a single API instance;
  // with several instances this would move to Redis.
  private readonly sent = new Map<string, number[]>();

  constructor(private readonly prisma: PrismaService) {}

  // Only customers open conversations, so a provider can never message strangers first.
  async startConversation(customerId: string, providerProfileId: string) {
    const provider = await this.prisma.providerProfile.findUnique({
      where: { id: providerProfileId },
      select: { id: true, userId: true, user: { select: { name: true } } },
    });
    if (!provider) throw new NotFoundException('Provider not found');
    if (provider.userId === customerId) throw new BadRequestException('You cannot message yourself');

    const conversation = await this.prisma.conversation.upsert({
      where: { customerId_providerId: { customerId, providerId: provider.id } },
      create: { customerId, providerId: provider.id },
      update: {},
      select: { id: true, customerId: true, providerId: true, lastMessageAt: true },
    });
    return {
      id: conversation.id,
      customerId: conversation.customerId,
      providerId: conversation.providerId,
      otherName: provider.user.name,
      lastMessage: null as MessageView | null,
      unreadCount: 0,
      lastMessageAt: conversation.lastMessageAt.toISOString(),
    };
  }

  async listConversations(user: AuthUser) {
    const rows = await this.prisma.conversation.findMany({
      where: participantWhere(user.id),
      orderBy: { lastMessageAt: 'desc' },
      take: 100,
      select: {
        id: true,
        customerId: true,
        providerId: true,
        lastMessageAt: true,
        customer: { select: { name: true } },
        provider: { select: { userId: true, user: { select: { name: true } } } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1, select: MESSAGE_SELECT },
        _count: { select: { messages: { where: { readAt: null, senderId: { not: user.id } } } } },
      },
    });
    return rows.map((c) => ({
      id: c.id,
      customerId: c.customerId,
      providerId: c.providerId,
      otherName: c.customerId === user.id ? c.provider.user.name : c.customer.name,
      lastMessage: c.messages[0] ? toMessageView(c.messages[0]) : null,
      unreadCount: c._count.messages,
      lastMessageAt: c.lastMessageAt.toISOString(),
    }));
  }

  async unreadCount(user: AuthUser) {
    const count = await this.prisma.message.count({
      where: { readAt: null, senderId: { not: user.id }, conversation: participantWhere(user.id) },
    });
    return { count };
  }

  async listMessages(user: AuthUser, conversationId: string, before: string | undefined, limit: number) {
    await this.participantOrFail(user.id, conversationId);

    let cursorTime: Date | undefined;
    if (before) {
      const cursor = await this.prisma.message.findFirst({
        where: { id: before, conversationId },
        select: { createdAt: true },
      });
      if (!cursor) throw new BadRequestException('Unknown "before" message');
      cursorTime = cursor.createdAt;
    }

    const rows = await this.prisma.message.findMany({
      where: { conversationId, ...(cursorTime ? { createdAt: { lt: cursorTime } } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: MESSAGE_SELECT,
    });
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit).reverse();
    return { items: page.map(toMessageView), hasMore };
  }

  // Returns the saved message and the user ids that should receive it live.
  async send(user: AuthUser, conversationId: string, rawBody: unknown) {
    if (typeof rawBody !== 'string') throw new BadRequestException('body must be a string');
    const body = rawBody.trim();
    if (body.length === 0) throw new BadRequestException('Message cannot be empty');
    if (body.length > MAX_MESSAGE_LENGTH) {
      throw new BadRequestException(`Message is too long (maximum ${MAX_MESSAGE_LENGTH} characters)`);
    }
    const convo = await this.participantOrFail(user.id, conversationId);
    this.checkRate(user.id);

    const [message] = await this.prisma.$transaction([
      this.prisma.message.create({
        data: { conversationId, senderId: user.id, body },
        select: MESSAGE_SELECT,
      }),
      this.prisma.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: new Date() },
        select: { id: true },
      }),
    ]);
    return { message: toMessageView(message), recipients: [convo.customerId, convo.providerUserId] };
  }

  async markRead(user: AuthUser, conversationId: string) {
    const convo = await this.participantOrFail(user.id, conversationId);
    const readAt = new Date();
    const result = await this.prisma.message.updateMany({
      where: { conversationId, senderId: { not: user.id }, readAt: null },
      data: { readAt },
    });
    // `seen` tells the other person (the sender) that their messages were read, so the controller can push it live.
    const otherUserId = user.id === convo.customerId ? convo.providerUserId : convo.customerId;
    return {
      updated: result.count,
      seen: result.count > 0 ? { conversationId, readerId: user.id, readAt: readAt.toISOString(), otherUserId } : null,
    };
  }

  // Not a participant looks exactly like a missing conversation, so ids cannot be probed.
  private async participantOrFail(userId: string, conversationId: string) {
    if (!UUID_RE.test(conversationId)) throw new NotFoundException('Conversation not found');
    const row = await this.prisma.conversation.findFirst({
      where: { id: conversationId, ...participantWhere(userId) },
      select: { id: true, customerId: true, provider: { select: { userId: true } } },
    });
    if (!row) throw new NotFoundException('Conversation not found');
    return { id: row.id, customerId: row.customerId, providerUserId: row.provider.userId };
  }

  private checkRate(userId: string) {
    const now = Date.now();
    const recent = (this.sent.get(userId) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= MAX_MESSAGES_PER_MINUTE) {
      this.sent.set(userId, recent);
      throw new HttpException(
        'You are sending messages too fast. Wait a moment.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.sent.set(userId, recent);
    // Keep the map from growing forever.
    if (this.sent.size > 5000) {
      for (const [id, times] of this.sent) {
        if (times.every((t) => now - t >= 60_000)) this.sent.delete(id);
      }
    }
  }
}
