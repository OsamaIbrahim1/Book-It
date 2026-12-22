import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { ProvidersService } from './providers.service';

describe('ProvidersService', () => {
  let service: ProvidersService;

  const prisma = {
    providerProfile: { findUnique: jest.fn(), update: jest.fn() },
    availabilityRule: { findMany: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
    availabilityException: {
      findMany: jest.fn(),
      count: jest.fn(),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    booking: { findMany: jest.fn() },
    $transaction: jest.fn(),
  };
  const redis = { bump: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    prisma.providerProfile.findUnique.mockResolvedValue({ id: 'p1', userId: 'u1', timezone: 'UTC' });
    prisma.availabilityException.count.mockResolvedValue(0);
    prisma.availabilityException.findMany.mockResolvedValue([]);
    prisma.booking.findMany.mockResolvedValue([]);
    prisma.availabilityRule.findMany.mockResolvedValue([]);
    prisma.$transaction.mockResolvedValue([]);

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProvidersService,
        { provide: PrismaService, useValue: prisma },
        { provide: RedisService, useValue: redis },
      ],
    }).compile();
    service = moduleRef.get(ProvidersService);
  });

  describe('setMyAvailability', () => {
    it('rejects overlapping windows on the same day', async () => {
      await expect(
        service.setMyAvailability('u1', {
          rules: [
            { dayOfWeek: 1, startMinute: 540, endMinute: 720 },
            { dayOfWeek: 1, startMinute: 700, endMinute: 900 },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a window that ends before it starts', async () => {
      await expect(
        service.setMyAvailability('u1', { rules: [{ dayOfWeek: 1, startMinute: 600, endMinute: 600 }] }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('allows touching windows and different days', async () => {
      await service.setMyAvailability('u1', {
        rules: [
          { dayOfWeek: 1, startMinute: 540, endMinute: 720 },
          { dayOfWeek: 1, startMinute: 720, endMinute: 900 },
          { dayOfWeek: 2, startMinute: 540, endMinute: 900 },
        ],
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('refuses users without a provider profile', async () => {
      prisma.providerProfile.findUnique.mockResolvedValue(null);
      await expect(service.setMyAvailability('u1', { rules: [] })).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('updateMine', () => {
    it('rejects an invalid time zone', async () => {
      await expect(service.updateMine('u1', { timezone: 'Mars/Olympus' })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.providerProfile.update).not.toHaveBeenCalled();
    });

    it('saves a valid profile and clears the search cache', async () => {
      prisma.providerProfile.update.mockResolvedValue({
        id: 'p1',
        bio: 'Hi',
        city: 'Giza',
        timezone: 'Africa/Cairo',
        user: { name: 'Sam' },
      });
      const result = await service.updateMine('u1', { city: 'Giza', timezone: 'Africa/Cairo' });
      expect(result.city).toBe('Giza');
      expect(redis.bump).toHaveBeenCalledTimes(1);
    });
  });

  describe('setMyTimeOff', () => {
    const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

    it('closes a whole day when no windows are sent', async () => {
      const date = inDays(10);
      const result = await service.setMyTimeOff('u1', { date });
      expect(result).toMatchObject({ date, closed: true, windows: [], affectedBookings: 0 });
      expect(prisma.availabilityException.createMany).toHaveBeenCalledWith({
        data: [{ providerId: 'p1', date, startMinute: null, endMinute: null }],
      });
    });

    it('stores special hours as rows', async () => {
      const date = inDays(10);
      await service.setMyTimeOff('u1', { date, windows: [{ startMinute: 600, endMinute: 840 }] });
      expect(prisma.availabilityException.createMany).toHaveBeenCalledWith({
        data: [{ providerId: 'p1', date, startMinute: 600, endMinute: 840 }],
      });
    });

    it('rejects a past date', async () => {
      await expect(service.setMyTimeOff('u1', { date: inDays(-2) })).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects an impossible date', async () => {
      await expect(service.setMyTimeOff('u1', { date: '2026-02-31' })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects overlapping or inverted windows', async () => {
      const date = inDays(10);
      await expect(
        service.setMyTimeOff('u1', {
          date,
          windows: [
            { startMinute: 600, endMinute: 800 },
            { startMinute: 700, endMinute: 900 },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.setMyTimeOff('u1', { date, windows: [{ startMinute: 800, endMinute: 800 }] }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('counts bookings outside the new hours without cancelling them', async () => {
      const date = inDays(10);
      const at = (h: number) => new Date(`${date}T${String(h).padStart(2, '0')}:00:00.000Z`);
      prisma.booking.findMany.mockResolvedValue([
        { startsAt: at(10), endsAt: at(11) }, // inside 09:00-12:00
        { startsAt: at(15), endsAt: at(16) }, // outside
      ]);
      const result = await service.setMyTimeOff('u1', { date, windows: [{ startMinute: 540, endMinute: 720 }] });
      expect(result.affectedBookings).toBe(1);
    });

    it('counts every active booking when the day is closed', async () => {
      const date = inDays(10);
      prisma.booking.findMany.mockResolvedValue([
        { startsAt: new Date(`${date}T10:00:00.000Z`), endsAt: new Date(`${date}T11:00:00.000Z`) },
      ]);
      const result = await service.setMyTimeOff('u1', { date });
      expect(result.affectedBookings).toBe(1);
    });

    it('refuses users without a provider profile', async () => {
      prisma.providerProfile.findUnique.mockResolvedValue(null);
      await expect(service.setMyTimeOff('u1', { date: inDays(5) })).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('listMyTimeOff', () => {
    it('groups rows by date and marks closed days', async () => {
      prisma.availabilityException.findMany.mockResolvedValue([
        { date: '2099-01-01', startMinute: null, endMinute: null },
        { date: '2099-01-02', startMinute: 600, endMinute: 700 },
        { date: '2099-01-02', startMinute: 800, endMinute: 900 },
      ]);
      const { items } = await service.listMyTimeOff('u1');
      expect(items).toEqual([
        { date: '2099-01-01', closed: true, windows: [] },
        {
          date: '2099-01-02',
          closed: false,
          windows: [
            { startMinute: 600, endMinute: 700 },
            { startMinute: 800, endMinute: 900 },
          ],
        },
      ]);
    });
  });
});
