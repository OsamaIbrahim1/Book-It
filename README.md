# BookIt

A booking marketplace for local service providers. Customers search for a service, pick a free time, chat with the provider and pay online. Providers set their own working hours, days off and prices.

Built with NestJS, PostgreSQL, Prisma, Redis, BullMQ, Stripe and Next.js.

## Live demo

- Web: https://book-it-tan-eight.vercel.app
- API docs (Swagger): https://book-it-45tl.onrender.com/docs
- Health check: https://book-it-45tl.onrender.com/health

Demo logins: `customer@bookit.dev` and `provider@bookit.dev`, password `<demo password>`. You can also create your own account.

The API runs on a free Render instance, so the first request after a period of inactivity can take about a minute. Emails are disabled on the demo, and card payments only work with Stripe test cards.

## Screenshots

| Search | Pick a time |
|---|---|
| ![Search](docs/search.png) | ![Time slots](docs/slots.png) |

| Checkout | Provider dashboard |
|---|---|
| ![Checkout](docs/checkout.png) | ![Provider dashboard](docs/provider.png) |

## Highlights

- **No double bookings.** A row lock per provider inside a transaction, plus a PostgreSQL exclusion constraint as the last line of defense.
- **Idempotent Stripe webhook.** Signature check on the raw body, event ids stored and handled in one transaction, late payments refunded automatically.
- **Time zones done right.** Availability is wall-clock time in the provider's zone, slots are UTC, and daylight saving is covered by tests.
- **Flexible schedules.** Several working windows per day, one-off days off or special hours for a single date, and a time zone picker.
- **Real-time chat.** Customers message a provider before or after booking. Messages are saved in PostgreSQL and pushed live over a JWT-authenticated socket.io WebSocket, with a plain HTTP fallback. Read receipts show one tick when sent and two ticks with "Seen" once the other person has read it.
- **Resilient background work.** BullMQ jobs expire unpaid holds and send reminders. If Redis is down, the API keeps working.
- **Secure auth.** argon2 hashes, short-lived JWT access tokens, rotating refresh tokens with reuse detection.
- **Web app with Arabic and English.** Language switch with automatic right-to-left layout, light and dark themes, both remembered between visits.
- **Tested.** Unit tests, end-to-end tests against a real PostgreSQL (concurrency, webhook replay, the database constraint) and CI (lint, test, build) for the API and the web app.

## Stack

- **API** (this folder): NestJS 11, TypeScript (strict), PostgreSQL 16, Prisma 6, Redis, BullMQ, Stripe, socket.io, JWT, argon2, Swagger/OpenAPI, Jest.
- **Web** (`web/`): Next.js 15 (App Router), React, TypeScript.
- **Tooling:** Docker, docker-compose, GitHub Actions.

```
web/ (Next.js, :3001)  ->  API (NestJS, :3000)  ->  PostgreSQL  (bookings, users, payments, chat)
                                  |--> Redis  (cache, BullMQ queue)
                                  |--> Stripe (Checkout) --webhook--> API
```

## Run locally

You need Node.js 22, Docker and (for payments) a Stripe test account.

```bash
cp .env.example .env            # Windows: copy .env.example .env  (then set real JWT secrets)
docker compose up -d db redis   # Postgres and Redis only
npm install
npx prisma migrate dev          # applies prisma/migrations
npm run prisma:seed             # demo providers, services, hours and a sample chat
npm run start:dev
```

- API docs (Swagger UI): http://localhost:3000/docs
- OpenAPI JSON (Postman import): http://localhost:3000/docs-json
- Health check: http://localhost:3000/health

The seed creates 7 providers in Cairo, Giza, Alexandria, Riyadh and Dubai, each with services and working hours (some with split days), plus two customers. Local demo accounts use the password `Passw0rd!`: `customer@bookit.dev` and `provider@bookit.dev`. To use another password set `SEED_DEMO_PASSWORD` before seeding. The admin account is created locally with the demo password, and in production only when `SEED_ADMIN_PASSWORD` is set. Running the seed again never overwrites existing users.

### Run the web app

```bash
cd web
npm install
copy .env.example .env.local     # macOS/Linux: cp
npm run dev                      # http://localhost:3001
```

See [web/README.md](web/README.md). For payments, also run `stripe listen --events checkout.session.completed --forward-to localhost:3000/payments/webhook` and set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in `.env`. Without Stripe keys, checkout returns 503 and the rest of the app works.

### Configuration

| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | API | PostgreSQL connection string |
| `REDIS_URL` | API | Redis for cache and queues (optional) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | API | Token signing secrets, different from each other |
| `CORS_ORIGINS` | API | Comma-separated browser origins, also decides who can open the chat socket |
| `FRONTEND_URL` | API | Where Stripe sends customers back |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | API | Payments (optional) |
| `NEXT_PUBLIC_API_URL` | Web | Where the API runs |

Never commit `.env`. See `.env.example` for the full list.

## Try it in Swagger

1. `POST /auth/login` with a demo provider, copy `accessToken`, press **Authorize** and paste it.
2. `GET /services` (public) and copy a service `id` and its `provider.id`.
3. `GET /providers/{providerId}/slots?date=YYYY-MM-DD&serviceId=...` for a working day to see free slots.
4. As the provider: `PUT /providers/me/availability` to change working hours, `PUT /providers/me/time-off` to close a date, `POST /services` to add a service.

## Endpoints

| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | `/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout` | public | Accounts and token rotation |
| GET | `/auth/me` | any user | Current user |
| GET | `/services` | public | Search: `q`, `city`, `minPrice`, `maxPrice`, `providerId`, `sort`, `page`, `limit` |
| GET | `/services/:id` | public | One active service |
| POST, PATCH, DELETE | `/services`, `/services/:id` | provider (owner) | Manage own services (DELETE deactivates) |
| GET | `/providers/:id` | public | Profile with active services |
| GET | `/providers/:id/slots` | public | Free slots for one day and one service |
| GET, PATCH | `/providers/me` | provider | Own profile (bio, city, time zone) |
| GET, PUT | `/providers/me/availability` | provider | Weekly working hours (several windows per day) |
| GET, PUT | `/providers/me/time-off` | provider | Close a date or set special hours for it |
| DELETE | `/providers/me/time-off/:date` | provider | Go back to the weekly hours for a date |
| POST | `/bookings` | customer | Book a slot (PENDING, held 30 minutes) |
| GET | `/bookings`, `/bookings/:id` | participants, admin | Role-aware list and detail |
| PATCH | `/bookings/:id/cancel` | participants, admin | Cancel PENDING or CONFIRMED |
| PATCH | `/bookings/:id/confirm` | admin | Manual override (the Stripe webhook normally confirms) |
| PATCH | `/bookings/:id/complete` | provider, admin | Complete after the start time |
| POST | `/payments/checkout` | customer | Stripe Checkout URL for a PENDING booking |
| POST | `/payments/webhook` | Stripe (signature) | Confirms paid bookings, idempotent |
| POST | `/chat/conversations` | customer | Start (or reopen) the conversation with a provider |
| GET | `/chat/conversations`, `/chat/unread` | customer, provider | My conversations with unread counts |
| GET, POST | `/chat/conversations/:id/messages` | participants | History (paged) and send (HTTP fallback) |
| PATCH | `/chat/conversations/:id/read` | participants | Mark the other person's messages as read (the sender is told live) |
| WebSocket | `/chat` (socket.io) | customer, provider | `message:send` in, `message:new` and `messages:read` out. The access token goes in the handshake `auth.token` |

## Design notes

**Auth.** argon2 hashes. Refresh tokens are stored as SHA-256 hashes and rotate on every use; reusing an old one revokes all sessions of that user. Routes are protected by default, `@Public()` opens one and `@Roles()` restricts one.

**Time zones.** Availability is wall-clock time in the provider's IANA time zone; slots are returned as UTC ISO strings. The conversion handles daylight saving and is covered by unit tests.

**Slots.** Generated on demand from weekly rules and the service duration, minus past times and existing bookings (confirmed, or pending and not expired). They are not cached on purpose, because they change with every booking and must be accurate.

**Days off.** A date saved in `AvailabilityException` replaces the weekly rules for that date only (no windows means closed all day). The slot list and the booking endpoint use the same function, so a closed day cannot be booked by calling the API directly. Existing bookings are never cancelled automatically; the response says how many fall outside the new hours.

**No double booking, three layers.**
1. The requested time must equal a generated schedule slot.
2. Inside a transaction the provider row is locked with `SELECT ... FOR UPDATE`, stale holds are expired, overlaps are re-checked, then the booking is inserted.
3. A PostgreSQL exclusion constraint (`booking_no_overlap`, `btree_gist` + `tsrange`, half-open ranges) rejects overlapping PENDING or CONFIRMED bookings of one provider even if the code is bypassed. Conflicts return 409.

**Holds and jobs (BullMQ).** An unpaid booking holds its slot for 30 minutes. A delayed job expires it, a repeatable sweeper (every 60 s) catches lost jobs, and a reminder is queued 24 hours before a confirmed booking. Queue calls never fail a request: if Redis is down the API still works, and expired holds are also ignored when slots are computed.

**Status changes** are conditional updates (`WHERE status = ...`), so racing cancel, confirm and expire requests cannot corrupt a booking. Every change is written to `AuditLog`.

**Payments (Stripe Checkout).** The API never trusts the browser redirect. The customer pays on Stripe's page and the `checkout.session.completed` webhook confirms the booking. The webhook checks the signature on the raw body, records the event id and handles the event in one transaction: a replayed event id hits the primary key and is ignored, and a failure rolls back so Stripe retries. A payment that arrives after the hold ended is refunded automatically, using an idempotency key.

**Refund policy.** Provider or admin cancels: always refunded. Customer cancels 24 hours or more before the start: refunded. Later: not refunded.

**Chat.** One conversation per customer and provider, started by the customer so a provider cannot message strangers. Anyone who is not a participant gets 404. Messages are plain text (max 2000 characters), rate limited to 20 per minute per user, and saved before they are broadcast. The socket verifies the access token when it connects, joins a private room per user, and is closed when the token expires (the web app then reconnects with a fresh one). "Seen" is the `readAt` timestamp of a message: when a participant opens the conversation, the API marks the other person's messages as read and emits `messages:read` to the sender. With more than one API instance, add the socket.io Redis adapter and move the rate limiter to Redis.

**Caching.** Search results are cached in Redis for 60 seconds under a versioned key. Any change to a service or provider profile bumps the version, which invalidates everything at once. If Redis is down, the API logs one warning and keeps working without cache.

**Soft delete and ownership.** Deleting a service only deactivates it, so existing bookings keep their reference. A provider can only change their own services (403 otherwise).

**Web app.** Language and theme are stored in cookies, so the server renders the right direction and colours with no flash. Layouts use CSS logical properties, so right-to-left needs no separate stylesheet. Messages from the API stay in English.

## Tests

```bash
npm test             # unit tests (mocked database)
npm run test:e2e     # end-to-end: real HTTP + real PostgreSQL (database "bookit_test", created automatically)
npm run test:cov
```

The e2e suite proves the important guarantees: 10 simultaneous requests for one slot produce exactly one booking, the database constraint rejects overlaps on its own, expired holds free their slot, closed days cannot be booked, the Stripe webhook confirms a booking once and ignores replays, a reused refresh token revokes the session, and chat is private to its two participants. Run it against a local PostgreSQL (set `TEST_DATABASE_URL`), not a pooled cloud connection, because migrations need advisory locks.

## Deployment

The live demo runs on free tiers: Vercel for the web app, Render for the API and Redis, Neon for PostgreSQL. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the steps and environment variables.

## Roadmap

- [x] Setup, Docker, CI, schema, auth with refresh rotation, RBAC
- [x] Providers, availability, slot generation, service search with Redis cache, Swagger docs
- [x] Bookings, double-booking protection (lock + DB constraint), BullMQ expiry and reminders
- [x] Stripe checkout, idempotent webhook, refunds
- [x] Next.js frontend (customer booking and payment, provider dashboard)
- [x] Provider-defined hours: several windows per day, days off, time zone picker
- [x] Chat between customer and provider (REST + WebSocket) with read receipts
- [x] Redesign with dark mode and Arabic / English
- [x] Deployment
- [ ] Demo video

## Trade-offs

- Prisma cannot express exclusion constraints, so double-booking protection is a hand-written SQL migration (`prisma/migrations/*_booking_no_overlap`).
- The role is read from the access token, so a role change takes effect after the token expires (15 minutes).
- Chat messages are plain text only (no files), and there is no typing indicator or push notification when the tab is closed.
- Error messages from the API are not translated.
- On the free tier the API sleeps when idle, so open chat sockets close and reconnect on the next visit.

## License

MIT, see [LICENSE](LICENSE).
