import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ChatService, MAX_MESSAGES_PER_MINUTE } from './chat.service';

const CONVO = '11111111-1111-4111-8111-111111111111';
const customer = { id: 'cust-1', role: Role.CUSTOMER };
const provider = { id: 'prov-user', role: Role.PROVIDER };

describe('ChatService', () => {
  let service: ChatService;

  const prisma = {
    providerProfile: { findUnique: jest.fn() },
    conversation: { upsert: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    message: { create: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), updateMany: jest.fn(), count: jest.fn() },
    $transaction: jest.fn(),
  };

  const row = (over: Record<string, unknown> = {}) => ({
    id: 'm1',
    conversationId: CONVO,
    senderId: customer.id,
    body: 'hello',
    createdAt: new Date('2026-12-01T10:00:00Z'),
    readAt: null,
    ...over,
  });

  beforeEach(async () => {
    jest.resetAllMocks();
    prisma.conversation.findFirst.mockResolvedValue({
      id: CONVO,
      customerId: customer.id,
      provider: { userId: provider.id },
    });
    prisma.message.create.mockResolvedValue(row());
    prisma.conversation.update.mockResolvedValue({ id: CONVO });
    prisma.$transaction.mockImplementation((ops: unknown[]) => Promise.all(ops));

    const moduleRef = await Test.createTestingModule({
      providers: [ChatService, { provide: PrismaService, useValue: prisma }],
    }).compile();
    service = moduleRef.get(ChatService);
  });

  describe('startConversation', () => {
    it('opens (or reopens) a conversation with a provider', async () => {
      prisma.providerProfile.findUnique.mockResolvedValue({ id: 'pp1', userId: provider.id, user: { name: 'Sam' } });
      prisma.conversation.upsert.mockResolvedValue({
        id: CONVO,
        customerId: customer.id,
        providerId: 'pp1',
        lastMessageAt: new Date(),
      });
      const result = await service.startConversation(customer.id, 'pp1');
      expect(result).toMatchObject({ id: CONVO, otherName: 'Sam', unreadCount: 0, lastMessage: null });
      expect(prisma.conversation.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ where: { customerId_providerId: { customerId: customer.id, providerId: 'pp1' } } }),
      );
    });

    it('404s for an unknown provider', async () => {
      prisma.providerProfile.findUnique.mockResolvedValue(null);
      await expect(service.startConversation(customer.id, 'nope')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('refuses to message yourself', async () => {
      prisma.providerProfile.findUnique.mockResolvedValue({ id: 'pp1', userId: customer.id, user: { name: 'Me' } });
      await expect(service.startConversation(customer.id, 'pp1')).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.conversation.upsert).not.toHaveBeenCalled();
    });
  });

  describe('send', () => {
    it('saves a trimmed message and returns both participants as recipients', async () => {
      const result = await service.send(customer, CONVO, '  hello  ');
      expect(prisma.message.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: { conversationId: CONVO, senderId: customer.id, body: 'hello' } }),
      );
      expect(result.message.body).toBe('hello');
      expect(result.recipients.sort()).toEqual([customer.id, provider.id].sort());
    });

    it('rejects empty, whitespace-only, non-string and oversized bodies', async () => {
      await expect(service.send(customer, CONVO, '')).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.send(customer, CONVO, '   ')).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.send(customer, CONVO, 42)).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.send(customer, CONVO, 'x'.repeat(2001))).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.message.create).not.toHaveBeenCalled();
    });

    it('treats a conversation you are not in (or a bad id) as not found', async () => {
      prisma.conversation.findFirst.mockResolvedValue(null);
      await expect(service.send({ id: 'stranger', role: Role.CUSTOMER }, CONVO, 'hi')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(service.send(customer, 'not-a-uuid', 'hi')).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.message.create).not.toHaveBeenCalled();
    });

    it('limits how fast one user can send', async () => {
      for (let i = 0; i < MAX_MESSAGES_PER_MINUTE; i++) await service.send(customer, CONVO, `m${i}`);
      const err = await service.send(customer, CONVO, 'one too many').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(429);
      // Another user is not affected.
      prisma.conversation.findFirst.mockResolvedValue({
        id: CONVO,
        customerId: customer.id,
        provider: { userId: provider.id },
      });
      await expect(service.send(provider, CONVO, 'reply')).resolves.toBeDefined();
    });
  });

  describe('listMessages', () => {
    it('returns the latest page oldest-first and says when more exist', async () => {
      prisma.message.findMany.mockResolvedValue([
        row({ id: 'm3', createdAt: new Date('2026-12-01T10:03:00Z') }),
        row({ id: 'm2', createdAt: new Date('2026-12-01T10:02:00Z') }),
        row({ id: 'm1', createdAt: new Date('2026-12-01T10:01:00Z') }),
      ]);
      const page = await service.listMessages(customer, CONVO, undefined, 2);
      expect(page.items.map((m) => m.id)).toEqual(['m2', 'm3']);
      expect(page.hasMore).toBe(true);
    });

    it('rejects a before cursor from another conversation', async () => {
      prisma.message.findFirst.mockResolvedValue(null);
      await expect(service.listMessages(customer, CONVO, 'other-msg', 50)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('hides the conversation from non-participants', async () => {
      prisma.conversation.findFirst.mockResolvedValue(null);
      await expect(service.listMessages({ id: 'x', role: Role.CUSTOMER }, CONVO, undefined, 50)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('markRead', () => {
    it('only marks messages from the other person', async () => {
      prisma.message.updateMany.mockResolvedValue({ count: 3 });
      const result = await service.markRead(customer, CONVO);
      expect(result.updated).toBe(3);
      // The other participant (the provider's user) is the one who is told "seen".
      expect(result.seen).toMatchObject({ conversationId: CONVO, readerId: customer.id });
      expect(result.seen?.otherUserId).not.toBe(customer.id);
      expect(prisma.message.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { conversationId: CONVO, senderId: { not: customer.id }, readAt: null },
        }),
      );
    });
  });

  describe('markRead with nothing new', () => {
    it('does not report "seen" when no message changed', async () => {
      prisma.message.updateMany.mockResolvedValue({ count: 0 });
      const result = await service.markRead(customer, CONVO);
      expect(result).toEqual({ updated: 0, seen: null });
    });
  });

  describe('listConversations', () => {
    it('shows the other person name and the unread count', async () => {
      prisma.conversation.findMany.mockResolvedValue([
        {
          id: CONVO,
          customerId: customer.id,
          providerId: 'pp1',
          lastMessageAt: new Date('2026-12-01T10:00:00Z'),
          customer: { name: 'Cora' },
          provider: { userId: provider.id, user: { name: 'Sam' } },
          messages: [row()],
          _count: { messages: 2 },
        },
      ]);
      const asCustomer = await service.listConversations(customer);
      expect(asCustomer[0]).toMatchObject({ otherName: 'Sam', unreadCount: 2 });
      const asProvider = await service.listConversations(provider);
      expect(asProvider[0].otherName).toBe('Cora');
    });
  });
});
