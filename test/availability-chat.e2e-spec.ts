import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient, Role } from '@prisma/client';
import request from 'supertest';
import { createApp, resetDatabase } from './helpers';

// Real HTTP and PostgreSQL: days off change the bookable slots, and chat is limited to its two participants.
describe('Days off and chat (e2e)', () => {
  let app: INestApplication;
  const prisma = new PrismaClient();
  const jwt = new JwtService({});

  let providerProfileId: string;
  let serviceId: string;
  let provider: { id: string; token: string };
  let customer: { id: string; token: string };
  let stranger: { id: string; token: string };

  const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10); // 5 days ahead, UTC provider
  const token = (id: string, role: Role) =>
    jwt.sign({ sub: id, role }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: 600 });
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const slotsOf = async () => {
    const res = await request(app.getHttpServer()).get(
      `/providers/${providerProfileId}/slots?date=${day}&serviceId=${serviceId}`,
    );
    return (res.body.slots as { startsAt: string }[]).map((s) => s.startsAt);
  };

  beforeAll(async () => {
    app = await createApp();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    const p = await prisma.user.create({
      data: {
        email: 'provider@chat.test',
        name: 'Provider',
        passwordHash: 'x',
        role: Role.PROVIDER,
        providerProfile: {
          create: {
            timezone: 'UTC',
            availability: {
              create: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startMinute: 540, endMinute: 1020 })),
            },
            services: { create: [{ title: 'Haircut', priceCents: 2500, durationMin: 60 }] },
          },
        },
      },
      include: { providerProfile: { include: { services: true } } },
    });
    providerProfileId = p.providerProfile!.id;
    serviceId = p.providerProfile!.services[0].id;
    provider = { id: p.id, token: token(p.id, Role.PROVIDER) };

    const make = async (email: string) => {
      const u = await prisma.user.create({ data: { email, name: email, passwordHash: 'x', role: Role.CUSTOMER } });
      return { id: u.id, token: token(u.id, Role.CUSTOMER) };
    };
    customer = await make('customer@chat.test');
    stranger = await make('stranger@chat.test');
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('days off', () => {
    it('closing a date removes its slots, and removing the day off brings them back', async () => {
      expect((await slotsOf()).length).toBeGreaterThan(0);

      const closed = await request(app.getHttpServer())
        .put('/providers/me/time-off')
        .set(auth(provider.token))
        .send({ date: day });
      expect(closed.status).toBe(200);
      expect(closed.body).toMatchObject({ date: day, closed: true });
      expect(await slotsOf()).toEqual([]);

      const removed = await request(app.getHttpServer())
        .delete(`/providers/me/time-off/${day}`)
        .set(auth(provider.token));
      expect(removed.status).toBe(200);
      expect((await slotsOf()).length).toBeGreaterThan(0);
    });

    it('special hours replace the weekly hours for that date only', async () => {
      await request(app.getHttpServer())
        .put('/providers/me/time-off')
        .set(auth(provider.token))
        .send({ date: day, windows: [{ startMinute: 600, endMinute: 720 }] })
        .expect(200);
      expect(await slotsOf()).toEqual([`${day}T10:00:00.000Z`, `${day}T11:00:00.000Z`]);
    });

    it('the booking endpoint also refuses a closed date', async () => {
      await request(app.getHttpServer()).put('/providers/me/time-off').set(auth(provider.token)).send({ date: day });
      const res = await request(app.getHttpServer())
        .post('/bookings')
        .set(auth(customer.token))
        .send({ serviceId, startsAt: `${day}T09:00:00.000Z` });
      expect(res.status).toBe(400);
    });

    it('only providers can manage days off', async () => {
      const res = await request(app.getHttpServer())
        .put('/providers/me/time-off')
        .set(auth(customer.token))
        .send({ date: day });
      expect(res.status).toBe(403);
    });
  });

  describe('chat', () => {
    const start = () =>
      request(app.getHttpServer())
        .post('/chat/conversations')
        .set(auth(customer.token))
        .send({ providerId: providerProfileId });

    it('a customer opens one conversation per provider and both sides can talk', async () => {
      const a = await start();
      const b = await start();
      expect(a.status).toBe(201);
      expect(b.body.id).toBe(a.body.id);

      const sent = await request(app.getHttpServer())
        .post(`/chat/conversations/${a.body.id}/messages`)
        .set(auth(customer.token))
        .send({ body: 'Are you free on Friday?' });
      expect(sent.status).toBe(201);

      const providerList = await request(app.getHttpServer()).get('/chat/conversations').set(auth(provider.token));
      expect(providerList.body[0]).toMatchObject({ unreadCount: 1, otherName: 'customer@chat.test' });
      expect(providerList.body[0].lastMessage.body).toBe('Are you free on Friday?');

      await request(app.getHttpServer())
        .post(`/chat/conversations/${a.body.id}/messages`)
        .set(auth(provider.token))
        .send({ body: 'Yes, after 2pm.' })
        .expect(201);
      await request(app.getHttpServer())
        .patch(`/chat/conversations/${a.body.id}/read`)
        .set(auth(provider.token))
        .expect(200);

      const history = await request(app.getHttpServer())
        .get(`/chat/conversations/${a.body.id}/messages`)
        .set(auth(customer.token));
      expect(history.body.items.map((m: { body: string }) => m.body)).toEqual([
        'Are you free on Friday?',
        'Yes, after 2pm.',
      ]);
      const unread = await request(app.getHttpServer()).get('/chat/unread').set(auth(customer.token));
      expect(unread.body.count).toBe(1); // the provider's reply
    });

    it('a stranger cannot read or write in someone else conversation', async () => {
      const convo = await start();
      const read = await request(app.getHttpServer())
        .get(`/chat/conversations/${convo.body.id}/messages`)
        .set(auth(stranger.token));
      expect(read.status).toBe(404);
      const write = await request(app.getHttpServer())
        .post(`/chat/conversations/${convo.body.id}/messages`)
        .set(auth(stranger.token))
        .send({ body: 'hi' });
      expect(write.status).toBe(404);
    });

    it('a provider cannot start a conversation, and empty messages are refused', async () => {
      const asProvider = await request(app.getHttpServer())
        .post('/chat/conversations')
        .set(auth(provider.token))
        .send({ providerId: providerProfileId });
      expect(asProvider.status).toBe(403);

      const convo = await start();
      const empty = await request(app.getHttpServer())
        .post(`/chat/conversations/${convo.body.id}/messages`)
        .set(auth(customer.token))
        .send({ body: '   ' });
      expect(empty.status).toBe(400);
    });

    it('requires a token', async () => {
      expect((await request(app.getHttpServer()).get('/chat/conversations')).status).toBe(401);
    });
  });
});
