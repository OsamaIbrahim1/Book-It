import { PrismaClient, Role } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

// Local default. For a public demo set SEED_DEMO_PASSWORD to something unique (the README may show it).
const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD ?? 'Passw0rd!';
const IS_PROD = process.env.NODE_ENV === 'production';

type Window = [string, string]; // 'HH:MM' local time in the provider's time zone
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

interface SeedProvider {
  email: string;
  name: string;
  bio: string;
  city: string;
  timezone: string;
  // Day of week (0 = Sunday) to one or more windows. Days that are missing are days off.
  hours: Record<number, Window[]>;
  services: { title: string; description: string; priceCents: number; durationMin: number }[];
}

const WEEK_SUN_THU = [0, 1, 2, 3, 4];
const WEEK_SAT_THU = [6, 0, 1, 2, 3, 4];
const days = (list: number[], windows: Window[]) => Object.fromEntries(list.map((d) => [d, windows]));

const PROVIDERS: SeedProvider[] = [
  {
    email: 'provider@bookit.dev',
    name: 'Demo Provider',
    bio: 'Experienced home technician. AC, electrical and small repairs.',
    city: 'Cairo',
    timezone: 'Africa/Cairo',
    hours: days(WEEK_SUN_THU, [['09:00', '17:00']]),
    services: [
      { title: 'AC maintenance', description: 'Cleaning, gas check and filter replacement for split units.', priceCents: 2500, durationMin: 60 },
      { title: 'Electrical inspection', description: 'Full home inspection with a short written report.', priceCents: 4000, durationMin: 90 },
    ],
  },
  {
    email: 'salma.hair@bookit.dev',
    name: 'Salma Hassan',
    bio: 'Hair stylist with 8 years of experience. Cuts, colour and styling.',
    city: 'Cairo',
    timezone: 'Africa/Cairo',
    // Split day: morning and evening, closed Friday.
    hours: days(WEEK_SAT_THU, [['10:00', '14:00'], ['17:00', '21:00']]),
    services: [
      { title: 'Haircut and styling', description: 'Wash, cut and blow-dry.', priceCents: 1800, durationMin: 45 },
      { title: 'Hair colour', description: 'Full colour with a consultation first.', priceCents: 6000, durationMin: 120 },
      { title: 'Bridal trial', description: 'Trial session before the big day.', priceCents: 9000, durationMin: 150 },
    ],
  },
  {
    email: 'omar.fit@bookit.dev',
    name: 'Omar Khaled',
    bio: 'Certified personal trainer. Strength, mobility and weight loss plans.',
    city: 'Giza',
    timezone: 'Africa/Cairo',
    hours: days([0, 1, 2, 3, 4, 5], [['06:00', '10:00'], ['16:00', '20:00']]),
    services: [
      { title: 'Personal training session', description: 'One to one session at your gym or at home.', priceCents: 1500, durationMin: 60 },
      { title: 'Fitness assessment', description: 'Body measurements, mobility test and a starter plan.', priceCents: 2000, durationMin: 45 },
    ],
  },
  {
    email: 'mona.clean@bookit.dev',
    name: 'Mona Adel',
    bio: 'Home cleaning team. We bring all the supplies.',
    city: 'Alexandria',
    timezone: 'Africa/Cairo',
    hours: days(WEEK_SAT_THU, [['08:00', '16:00']]),
    services: [
      { title: 'Apartment deep clean', description: 'Kitchen, bathrooms, floors and windows.', priceCents: 3500, durationMin: 180 },
      { title: 'Quick tidy', description: 'Two hours of light cleaning.', priceCents: 1500, durationMin: 120 },
    ],
  },
  {
    email: 'youssef.tutor@bookit.dev',
    name: 'Youssef Nabil',
    bio: 'Maths and physics tutor for high school and first year university.',
    city: 'Cairo',
    timezone: 'Africa/Cairo',
    hours: days([0, 1, 2, 3, 4], [['15:00', '21:00']]),
    services: [
      { title: 'Maths tutoring', description: 'Online or at your place. Bring your questions.', priceCents: 1200, durationMin: 60 },
      { title: 'Exam revision (2 hours)', description: 'Focused revision before exams.', priceCents: 2200, durationMin: 120 },
    ],
  },
  {
    email: 'laila.photo@bookit.dev',
    name: 'Laila Farouk',
    bio: 'Portrait and family photographer. Edited photos in 3 days.',
    city: 'Riyadh',
    timezone: 'Asia/Riyadh',
    hours: days([0, 1, 2, 3, 4, 6], [['09:00', '12:00'], ['16:00', '19:00']]),
    services: [
      { title: 'Portrait session', description: '30 edited photos, one location.', priceCents: 7500, durationMin: 60 },
      { title: 'Family session', description: 'Up to 6 people, 50 edited photos.', priceCents: 12000, durationMin: 90 },
    ],
  },
  {
    email: 'karim.car@bookit.dev',
    name: 'Karim Mostafa',
    bio: 'Mobile car care: wash, polish and interior detailing.',
    city: 'Dubai',
    timezone: 'Asia/Dubai',
    hours: days([1, 2, 3, 4, 5, 6], [['08:00', '18:00']]),
    services: [
      { title: 'Car wash and vacuum', description: 'Exterior wash and interior vacuum at your location.', priceCents: 2000, durationMin: 45 },
      { title: 'Full detailing', description: 'Polish, wax and deep interior clean.', priceCents: 11000, durationMin: 240 },
    ],
  },
];

async function ensureUser(email: string, name: string, role: Role, passwordHash: string) {
  // upsert with an empty update: running the seed again never changes a password someone already set.
  return prisma.user.upsert({ where: { email }, update: {}, create: { email, name, passwordHash, role } });
}

async function ensureProvider(p: SeedProvider, passwordHash: string) {
  const user = await ensureUser(p.email, p.name, Role.PROVIDER, passwordHash);
  const existing = await prisma.providerProfile.findUnique({ where: { userId: user.id }, select: { id: true } });
  if (existing) return existing.id; // already seeded (or edited by the provider): leave it alone

  const profile = await prisma.providerProfile.create({
    data: {
      userId: user.id,
      bio: p.bio,
      city: p.city,
      timezone: p.timezone,
      services: { create: p.services },
      availability: {
        create: Object.entries(p.hours).flatMap(([day, windows]) =>
          windows.map(([start, end]) => ({ dayOfWeek: Number(day), startMinute: mins(start), endMinute: mins(end) })),
        ),
      },
    },
    select: { id: true },
  });
  return profile.id;
}

async function main() {
  const passwordHash = await argon2.hash(DEMO_PASSWORD);

  // The admin account is private. In production it is created only when you provide its own password.
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? (IS_PROD ? undefined : DEMO_PASSWORD);
  if (adminPassword) {
    await ensureUser('admin@bookit.dev', 'Admin', Role.ADMIN, await argon2.hash(adminPassword));
  } else {
    console.log('Skipped the admin account (set SEED_ADMIN_PASSWORD to create it in production).');
  }

  const customer = await ensureUser('customer@bookit.dev', 'Demo Customer', Role.CUSTOMER, passwordHash);
  await ensureUser('nour@bookit.dev', 'Nour Samir', Role.CUSTOMER, passwordHash);

  const profileIds: Record<string, string> = {};
  for (const p of PROVIDERS) profileIds[p.email] = await ensureProvider(p, passwordHash);

  // A sample conversation so the Messages page is not empty on the demo.
  const demoProviderProfile = profileIds['provider@bookit.dev'];
  const demoProvider = await prisma.providerProfile.findUniqueOrThrow({
    where: { id: demoProviderProfile },
    select: { userId: true },
  });
  const convo = await prisma.conversation.upsert({
    where: { customerId_providerId: { customerId: customer.id, providerId: demoProviderProfile } },
    update: {},
    create: { customerId: customer.id, providerId: demoProviderProfile },
    select: { id: true },
  });
  if ((await prisma.message.count({ where: { conversationId: convo.id } })) === 0) {
    const t0 = Date.now() - 3 * 3600_000;
    const at = (minutesLater: number) => new Date(t0 + minutesLater * 60_000);
    const seen = at(20);
    await prisma.message.createMany({
      data: [
        { conversationId: convo.id, senderId: customer.id, body: 'Hi, do you service inverter split units?', createdAt: at(0), readAt: seen },
        { conversationId: convo.id, senderId: demoProvider.userId, body: 'Yes, all brands. Tell me the model and I will bring the right filters.', createdAt: at(12), readAt: seen },
        { conversationId: convo.id, senderId: customer.id, body: 'Great, it is a 2022 Carrier. I will book Sunday morning.', createdAt: at(18), readAt: null },
      ],
    });
    await prisma.conversation.update({ where: { id: convo.id }, data: { lastMessageAt: at(18) } });
  }

  const providers = await prisma.providerProfile.count();
  const services = await prisma.service.count();
  console.log(`Seed complete: ${providers} providers, ${services} services.`);
  console.log(`Demo accounts: customer@bookit.dev, provider@bookit.dev (password from SEED_DEMO_PASSWORD, local default: ${DEMO_PASSWORD}).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
