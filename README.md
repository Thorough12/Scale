# Swift: home care scheduling, dispatch and secure messaging

Swift is a web app for home care agencies. Agency staff, aides and clients each sign in to their own view of the same agency.

- **Agency staff** use a weekly coverage board. They can create shifts (including weekly repeats), assign and reassign aides (ranked by distance, with double-booking blocked), cancel shifts, and approve or decline client requests. They can watch call-outs live, manage client and aide accounts with full demographics and photos, and review a tamper-evident access log.
- **Aides** see their shifts and can call off a shift. They can see and claim open shifts within 10 miles, answer "Can you cover a shift?" calls, and message the agency and their clients.
- **Clients** see their visits and caregiver. They can request or cancel visits and message the agency and their care team.

### When a caregiver calls off
1. The shift reopens, and the client and agency are notified immediately.
2. Every free, active aide within **10 miles** of the client gets an in-app alert and a text message.
3. Swift then **calls aides one at a time, nearest first**. Each aide gets a ringing screen in the app, and a real phone call ("press 1 to accept") when Twilio is configured. If an aide declines, doesn't answer, or becomes busy, the next aide is called.
4. The first aide to accept is assigned, and all other calls stop. If no one accepts, the agency is told to assign the shift by hand.

New open shifts and approved client requests are announced the same way.

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | **React 19** + **TypeScript**, **Vite**, React Router, **TanStack Query**, Server-Sent Events for live updates, Atkinson Hyperlegible typeface (designed for low-vision readers) |
| API | **Node.js 22** + **Express 5** + **TypeScript**, **Zod** validation (schemas shared with the frontend), pino structured logging with PHI redaction |
| Database | **PostgreSQL 16** with **Drizzle ORM** and SQL migrations |
| Jobs & real-time | **Redis 7** + **BullMQ** (call-out ring timers, SMS/voice with retries), Redis pub/sub to fan out live events across API instances |
| Integrations | **AWS End User Messaging** or **Twilio** (SMS), **Twilio** (voice IVR), **Amazon Translate / Google Cloud Translation / DeepL / LibreTranslate** (16 languages), **US Census or Google geocoding** |
| Security | AES-256-GCM field encryption with key rotation, bcrypt, TOTP two-step verification, server-side sessions, CSRF tokens, Redis-backed rate limits, strict CSP, hash-chained audit log |
| Delivery | Docker images (API/worker and nginx web), Docker Compose, GitHub Actions CI |
| Tests | **Vitest** + Supertest integration tests against real PostgreSQL and Redis |

```
apps/
  api/            Express API + BullMQ worker (TypeScript)
    src/db/       Drizzle schema, migrations runner, demo seed
    src/routes/   auth, users, shifts, messages, misc (events, notifications, audit), telephony
    src/services/ dispatch (radius + call cascade), queues, notify, telephony, translate
    drizzle/      SQL migrations (incl. append-only audit trigger)
    test/         unit + integration tests
  web/            React app (Vite)
packages/
  shared/         types, constants and Zod schemas used by both apps
deploy/           nginx config
infra/            AWS CDK stack + GitHub deploy access template
docs/             ARCHITECTURE.md, HIPAA.md, API.md, DEPLOY-AWS.md
```

## Run it locally

Requires Node.js 22+, PostgreSQL 14+ and Redis 6+. If you have Docker, the easiest way to get PostgreSQL and Redis is `docker compose up -d postgres redis`.

```bash
npm install
npm run build -w @swift/shared
createdb swift                      # or point DATABASE_URL at your database
npm run db:seed                      # migrations + demo agency (wipes the database)
npm run dev                          # API :4000, worker, web :5173
```

Open http://localhost:5173. All demo accounts use the password `CareTeam!2026`:
- Agency admin: `admin@brightwater.care`
- Aides: `maria.lopez@brightwater.care`, `lin.chen@brightwater.care`, …
- Clients: `walter.green@example.com`, `ana.rodriguez@example.com`, …

To see a call-off end to end, open three browser profiles: the admin on **Today**, Maria on **My shifts**, and Lin. Call off Maria's visit with Ana Rodríguez. Lin's screen rings, and the admin's call ladder updates live.

## Deploy to AWS

See [docs/DEPLOY-AWS.md](docs/DEPLOY-AWS.md). Setup is one CloudFormation template and two GitHub variables. After that, every deploy is one click on **Actions → Deploy to AWS**. The stack uses ECS Fargate, RDS PostgreSQL, ElastiCache Redis, EFS and CloudFront, defined in `infra/` with AWS CDK.

## Demo build

`npm run build:demo -w @swift/web` builds a static copy of the web app that runs against a sample backend inside the browser. It has demo logins and sample data, and is useful for showing the product. Don't put real patient information into it.

## Run with Docker

```bash
cp .env.example .env      # set PHI_KEYS, POSTGRES_PASSWORD, REDIS_PASSWORD, PUBLIC_URL
docker compose up -d --build
```

This starts PostgreSQL, Redis, a one-off migration job, the API, the worker, and the web app (nginx) on port 8080. Put a TLS-terminating load balancer or reverse proxy in front of it.

## Tests

```bash
createdb swift_test
npm test
```

There are 28 tests:
- **Encryption:** round-trip, tamper detection, key rotation.
- **TOTP:** RFC test vectors.
- **Photos:** EXIF stripping.
- **Authentication:** login, identical errors for unknown emails, lockout, CSRF, idle timeout, password policy, forced password change.
- **Access rules (minimum necessary):** what aides and clients can see.
- **Encryption at rest:** messages and records.
- **Call-off cascade:** radius filtering, nearest-first order, decline moves to the next aide, accept assigns the shift.
- **Unanswered calls:** advance via the worker's timer.
- **Race conditions:** two aides claiming the same shift at once, and double-booking an aide.
- **Client requests:** request, then approval.
- **Audit log:** chain verification, and edits blocked at the database.
- **Account deletion:** an aide's future shifts are released.

CI runs typecheck, tests, the web build, `npm audit` and both Docker builds on every push.

## Configuration

See [`.env.example`](.env.example). The production essentials are `PHI_KEYS`, `DATABASE_URL` (TLS), `REDIS_URL` (TLS and password), `PUBLIC_URL` and `REQUIRE_MFA_FOR_ADMINS=true`. To enable text alerts, set `AWS_SMS_FROM` (AWS End User Messaging) or Twilio credentials; phone call-outs need Twilio. To enable message translation, set `TRANSLATE_PROVIDER` (`aws` for Amazon Translate).

## Compliance

[docs/HIPAA.md](docs/HIPAA.md) maps each HIPAA Security Rule safeguard to the code. It also lists what the agency itself must do, such as Business Associate Agreements, a risk analysis, and policies. Software alone cannot make an organization HIPAA compliant.
