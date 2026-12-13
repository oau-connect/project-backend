# OAU Connect API — Stage 1

Stage 1 provides the TypeScript/Express foundation, PostgreSQL/Prisma schema and initial migration, configuration, common error handling, authentication, role middleware, profiles and health endpoint. Later-stage product features are intentionally not implemented.

## Requirements

- Node.js 20+
- PostgreSQL 14+
- npm

## 1. Install

```bash
npm install
cp .env.example .env
```

Set `DATABASE_URL` to your PostgreSQL database and replace `JWT_SECRET` with a random secret of at least 32 characters. Do not commit `.env`.

## 2. Create the database and run migrations

Create a PostgreSQL database named `oau_connect` (or update `DATABASE_URL`), then run:

```bash
npx prisma generate
npx prisma migrate dev --name stage1_initial
```

The initial migration is included in `prisma/migrations`. For an existing deployment, use `npm run prisma:deploy` instead of `migrate dev`.

## 3. Run the API

```bash
npm run dev
```

The default port is `3000`. The API prefix is `/api/v1`.

## Endpoints in Stage 1

- `GET /api/v1/health` — public health check.
- `POST /api/v1/auth/signup` — public student/tutor signup. Body: `{ "email", "password", "full_name", "phone?", "role": "student" | "tutor" }`.
- `POST /api/v1/auth/login` — public login. Body: `{ "email", "password" }`.
- `GET /api/v1/me` — authenticated profile and account details.
- `PATCH /api/v1/me/profile` — authenticated role-specific profile update.

Student profile fields: `faculty`, `department`, `level` (100/200/300/400/500), `courses` (course-code array).

Tutor profile fields: `display_name`, `bio`, `bank_code`, `account_number`, `account_name`.

Pass the JWT as `Authorization: Bearer <token>`. Signup and login return `{ success: true, data: { user, token } }`. Errors use `{ success: false, error: { code, message } }`.

Public signup cannot create admin accounts. Admin account provisioning is intentionally outside Stage 1's public API.

## 4. Tests

Create a separate test database and set `DATABASE_URL` to it before running tests. Then apply the migration and run:

```bash
npx prisma migrate deploy
npm test
```

The tests use the database configured by `DATABASE_URL` and clear their test records before each test. Do not point the test suite at production data.

## Useful commands

```bash
npm run typecheck
npm run build
npx prisma studio
```

## Environment variables

See `.env.example`. `TRUST_PROXY_HOPS` is numeric and defaults to `0`; do not set Express `trust proxy` to `true`.

## Manual checks

1. Provision PostgreSQL and configure `.env`.
2. Run the migration and start the API.
3. Test signup/login and the authenticated profile endpoints with a REST client.
4. Keep `.env` and all real secrets out of version control.

## Stage 2 — Tutorials

The tutorial API is available under `/api/v1`:

| Method | Endpoint | Access |
|---|---|---|
| GET | `/tutorials` | Student, tutor |
| GET | `/tutorials/:id` | Student, tutor |
| POST | `/tutorials` | Tutor |
| PATCH | `/tutorials/:id` | Owning tutor |
| POST | `/tutorials/:id/publish` | Owning tutor |
| POST | `/tutorials/:id/close` | Owning tutor |
| GET | `/tutor/tutorials` | Tutor |

Create payloads use `title`, `description`, optional `course_code`, `price_kobo`, `billing_period_days`, optional nullable `capacity`, and `schedule_slots`. Each slot has `day_of_week` (0 Sunday through 6 Saturday), `start_time`, `end_time` (`HH:MM`) and `location`.

Updates accept any subset of tutorial fields. If `schedule_slots` is included, it replaces the tutorial's existing slots; omitting it leaves existing slots unchanged. New tutorials start as `draft`. A tutor must have bank code, account number and account name saved on their tutor profile before publishing a paid tutorial, as required by the endpoint specification.

The browse endpoint returns published tutorials only and supports `search`, `courseCode`, `minPrice`, `maxPrice`, `page`, and `limit`. Price filters are integer kobo, consistent with the database convention. `GET /tutorials/:id` returns the tutor name, schedule slots and the requesting student's enrolment status (or `null` for tutors / students without an enrolment).

Validation rejects negative or fractional prices, invalid day numbers, malformed times, end times that are not later than start times, and overlapping slots on the same day in the submitted schedule. Ownership is checked before a tutor can update, publish or close a tutorial.

## Stage 3 — News feed and demo seed

### News endpoints

All routes use the `/api/v1` prefix:

| Method | Endpoint | Access |
|---|---|---|
| POST | `/news` | Tutor or admin |
| GET | `/news` | Student |

`POST /news` accepts `title`, `body`, `scope` (`general`, `faculty`, `department`, or `course`), optional `faculty`, `department`, `course_code`, and optional `levels` (an array containing only 100, 200, 300, 400 or 500). The target field is required for `faculty`, `department`, and `course` scopes. An omitted `levels` value defaults to an empty array.

`GET /news?page=1&limit=20` returns the student's targeted feed, newest first, with `items`, `page`, `limit`, and `total`. A post is included only when both conditions hold:

1. Scope matches: general always matches; faculty and department require exact equality with the student's profile; course requires the post's course code to occur in the student's `courses` array.
2. Level matches: the post's `levels` array is empty or contains the student's level.

The feed query combines those conditions with AND. Students cannot create posts.

### Demo seed

The default demo data lives in `prisma/seed-data/demo.json`. Edit or replace that JSON file to supply your own tutors, students, tutorials, schedule slots and news posts. IDs in the JSON should be valid UUIDs and email references must point to a tutor/author in the same file.

```bash
npm run seed
```

To use a different JSON file, set `SEED_DATA_FILE`:

```bash
SEED_DATA_FILE=prisma/seed-data/my-data.json npm run seed
```

The seed uses upserts for users, profiles, tutorials and news posts, so rerunning it updates records with matching emails/IDs. It replaces each seeded tutorial's schedule slots. Demo login credentials are included in the JSON and must be changed before using this seed outside local development.

### Stage 3 tests

```bash
npm test -- tests/news.test.ts
npm test
```

## Stage 4 – Novac and enrolment payments

### Configuration

Set `NOVAC_MOCK=true` for local development. The mock client creates local checkout URLs and supports `setPaymentResult(reference, 'successful' | 'failed' | 'abandoned')` for developer/test control. Set `NOVAC_MOCK=false` and provide `NOVAC_PUBLIC_KEY` and `NOVAC_SECRET_KEY` to use Novac. `SPLIT_ENABLED=false` omits split instructions while continuing to calculate and store the platform commission. `PLATFORM_FEE_PERCENT` defaults to `10`.

### Endpoints

- `POST /api/v1/tutor/payout-account` (tutor): `{ "bank_code": "058", "account_number": "0123456789", "account_name": "Account Name" }`. Creates/reuses a Novac sub-settlement reference and stores the payout details.
- `POST /api/v1/tutorials/:id/enrol` (student): starts a new enrolment or renewal and returns `{ enrolmentId, reference, checkoutUrl }`.
- `GET /api/v1/payments/:reference/status` (student, owner only): returns `paymentStatus`, `enrolmentStatus`, and `paidUntil`. Pending payments older than 20 seconds are verified before responding.

The fee is calculated in integer kobo: `round(amount_kobo * PLATFORM_FEE_PERCENT / 100)`, with the remainder assigned to the tutor. For example, a ₦100.00 tutorial at 10% has a ₦10.00 platform fee and ₦90.00 tutor share. Split details are sent only when `SPLIT_ENABLED=true`.

The Novac real client uses `POST /api/v1/split-payment`, `POST /api/v1/initiate`, and `GET /api/v1/checkout/:reference/verify` as described in Section 6 of the project specification. The redirect URL is currently `FRONTEND_URL`; update that configuration if the frontend supplies a dedicated payment-return URL.


## Stage 5: Novac webhook processing and payment recovery

- `POST /api/v1/webhooks/novac` accepts only requests whose resolved client IP is in `NOVAC_WEBHOOK_IPS` (comma-separated; defaults to `18.233.137.110`). Configure `TRUST_PROXY_HOPS` to the exact number of trusted proxies in front of Express. The app uses this numeric value; do not set Express trust proxy to `true`.
- Webhook bodies are treated as notifications only. For known references, the backend calls Novac verification and confirms only when the verified reference, amount, currency (`NGN`) and environment domain (`test` in development/test, `live` in production) all match the saved payment.
- Every webhook and verification attempt is written to `payment_events`. Unknown references are logged and acknowledged with HTTP 200. Duplicate successful notifications do not grant a second billing period. Failed and abandoned outcomes can later become successful after a fresh valid verification.
- A verified reversal notification for a previously successful payment marks the payment `reversed`, the enrolment `refunded`, and sets `paid_until` to the current time.
- A recheck runs every minute for `initiated`/`pending` payments older than 30 seconds and younger than 24 hours. The server stops the timer during graceful shutdown.
- `POST /api/v1/dev/mock-payment` is available only outside production when `NOVAC_MOCK=true`. Send `{ "reference": "...", "status": "successful" }` (or `failed`, `abandoned`, `pending`) to trigger a mock verification and apply its result.

Stage 5 environment settings:

```env
NOVAC_WEBHOOK_IPS=18.233.137.110
TRUST_PROXY_HOPS=0
```

Run Stage 5 tests with `npm test -- tests/payment-webhook.test.ts`.

## Stage 6: timetable, digital ID and check-in

Set `ID_SIGNING_SECRET` to a long, random secret (at least 32 characters) in `.env`. Keep it stable: changing it invalidates previously issued QR codes. The signed code format is `student_code.signature`, where the signature is HMAC-SHA256 encoded as base64url.

Student endpoints (Bearer token required):

- `GET /api/v1/me/timetable` — active enrolments' schedule slots grouped by `dayOfWeek` (0 Sunday through 6 Saturday). Enrolments whose `paidUntil` has passed are marked `expired` when read.
- `GET /api/v1/me/id` — returns `fullName`, `level`, `department`, `studentCode`, `qrCode`, `status` and `paidUntil`. `status` is `active` when at least one enrolment is currently paid, otherwise `inactive`; `paidUntil` is the latest active enrolment expiry.
- `GET /api/v1/me/reminders` — active enrolments expiring within the next seven days, earliest expiry first.

Tutor endpoints (Bearer token required):

- `POST /api/v1/checkin` with `{ "code": "<qrCode>", "tutorialId": "<uuid>" }`.
- `POST /api/v1/checkin/manual` with `{ "studentCode": "OAUC-XXXXXX", "tutorialId": "<uuid>" }` (or use `studentId` instead of `studentCode`).

Both check-in endpoints return `{ allowed, reason, student }`. A denied check-in uses one of `INVALID_CODE`, `NOT_YOUR_TUTORIAL`, `NOT_ENROLLED`, `EXPIRED` or `ALREADY_CHECKED_IN`. Successful check-ins are recorded as `qr` or `manual`; a student can only be checked in once per tutorial per UTC calendar date.

Run the Stage 6 tests with `npm test -- tests/checkin.test.ts` and the complete suite with `npm test`.
