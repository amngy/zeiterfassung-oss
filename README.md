# Zeiterfassung

[![CI](https://github.com/amngy/zeiterfassung-oss/actions/workflows/ci.yml/badge.svg)](https://github.com/amngy/zeiterfassung-oss/actions/workflows/ci.yml)
[![License: AGPL v3 or later](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue.svg)](LICENSE)

Self-hosted time tracking for small German companies, from a handful to a few
dozen employees.

It records working time in a tamper-evident (*revisionssicher*) way, checks it
against ArbZG, BUrlG and MiLoG with configurable defaults, manages vacation and
sick leave, and produces payroll-ready exports. The user interface is German.

> [!WARNING]
> **Not legal advice.** The compliance rules are technical defaults. Have them
> reviewed by your Steuerberater:in or Fachanwält:in before relying on them.

## Contents

- [Features](#features)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Deployment](#deployment)
- [Backup and restore](#backup-and-restore)
- [Security](#security)
- [Legal and data protection](#legal-and-data-protection)
- [Development](#development)
- [Contributing](#contributing)
- [License](#license)

## Features

- **Clock in and out, breaks** in the browser, by scanning a rotating QR code
  on an entrance terminal, or by name and PIN at the terminal.
- **Timesheets** by day, week and month with worked time, breaks and overtime.
- **Tamper-evident corrections.** Times are never overwritten: a correction
  creates a new version, goes through approval, and lands in an append-only
  audit trail.
- **ArbZG checks** for the daily maximum, mandatory breaks, rest periods,
  Sunday and holiday work, and a stricter profile for minors. They are shown as
  hints; recording is never blocked.
- **Automatic break deduction** (Pausenautomatik) when a required break was not
  recorded, derived at calculation time without rewriting the punches.
- **Overtime account** (Arbeitszeitkonto) per person with audited bookings.
- **Absences**: vacation, sick leave and eleven further kinds, with approval
  and personal and team calendars.
- **Calendar feed and read API**: a secret iCal URL per person and a token
  API. They show who is absent and for how long, never why.
- **E-Mail (optional)**: password reset for employees, invitations for new
  accounts, and notifications about approved or rejected requests and the leave
  notice. Off until an SMTP server is configured.
- **Leave account** per year with carry-over, year-end closing and the
  statutory leave notice as a PDF letter.
- **Public holidays** computed per Bundesland and year. Nothing to import.
- **Month closing** (Monatsabschluss) that locks a month once it has gone to
  payroll.
- **Exports**: payroll-ready CSV and PDF per employee and month, raw entries
  as CSV.
- **DSGVO tooling**: per-person data export (Art. 15), anonymisation (Art. 17)
  and a retention period.
- **Admin area** with user and schedule management, statistics, weekly trends
  and an audit log.

[docs/features.md](docs/features.md) describes how each of these behaves.

## Quick start

You need Node.js 20.9 or newer (22 is what CI uses, see [`.nvmrc`](.nvmrc)) and
Docker, or any PostgreSQL 14+ instead of Docker.

```bash
git clone https://github.com/amngy/zeiterfassung-oss.git
cd zeiterfassung-oss

npm install
docker compose -f docker-compose.dev.yml up -d   # local PostgreSQL
cp .env.example .env                             # then set AUTH_SECRET, see below
npx prisma migrate deploy
SEED_DEMO=true npm run db:seed                   # first admin + three demo employees
npm run dev
```

Set `AUTH_SECRET` in `.env` to a real value before starting:

```bash
openssl rand -base64 32
```

Open <http://localhost:3000> and sign in. The seed prints the credentials;
with the values from `.env.example` they are:

| Role | Email | Password |
|---|---|---|
| Admin | `admin@firma.de` | `ChangeMe!2026` |
| Employees | `anna@firma.de`, `bilal@firma.de`, `carla@firma.de` | `Mitarbeiter!2026` |

Admins must set up a second factor (TOTP) under *Mein Konto →
Zwei-Faktor-Anmeldung*. Until they have, the account behaves like an employee
account.

> [!IMPORTANT]
> These are development defaults. For a real installation set
> `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` before seeding, leave
> `SEED_DEMO` unset, and change the admin password after the first login.

## Configuration

All configuration is read from environment variables.
[`.env.example`](.env.example) has a commented template.

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string. |
| `AUTH_SECRET` | yes | Long random value that signs the session. Generate with `openssl rand -base64 32` or `npx auth secret`. |
| `AUTH_URL` | production | Public URL of the app, e.g. `https://zeit.example.com`. |
| `AUTH_TRUST_HOST` | production | `true` when running behind a reverse proxy. |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME` | seed only | The first administrator. In production the seed refuses to run without `SEED_ADMIN_PASSWORD`. |
| `SEED_DEMO` | no | `true` also creates three demo employees with sample absences. |
| `DEFAULT_BUNDESLAND` | no | Default holiday region, e.g. `NW`. Also editable in the app. |
| `APP_TIMEZONE` | no | Timezone for day boundaries. Default `Europe/Berlin`. |
| `SMTP_URL`, `MAIL_FROM` | no | Switch e-mail on (both needed, plus `AUTH_URL`, which every link in a mail uses). `SMTP_URL` is e.g. `smtp://user:pass@mail.example.com:587`, `MAIL_FROM` the sender, e.g. `Zeiterfassung <no-reply@firma.de>`. Without them there is no reset link, no invitation and no notification mail. |
| `CLIENT_IP_HEADER` | no | Header your reverse proxy *sets* to the client IP, used by the login throttle. Default `x-real-ip`; use `cf-connecting-ip` behind Cloudflare. |

Working-time rules, break policy, holidays, retention and terminals are
configured in the app under *Einstellungen*.

### Branding

Everything that identifies an organisation lives in
[`src/config/brand.ts`](src/config/brand.ts): product name, meta description,
logo, the © line on the login page and the two brand colours used by Tailwind
and the PDF export. To rebrand, edit that file and put your logo in `public/`.
The company name printed on reports is a separate setting under
*Einstellungen*.

## Deployment

The app is a standard Next.js server with a PostgreSQL database. Anywhere that
can run Node.js works:

```bash
npm ci
npm run build
npx prisma migrate deploy   # on every deploy, before starting
npm run start
```

Run it behind a reverse proxy that terminates TLS and sets the client-IP
header (see `CLIENT_IP_HEADER`). Never expose the app port directly.
`/api/health` reports database connectivity and is suitable as a health check.

### Railway

The repository ships a [`railway.json`](railway.json) that builds with
Nixpacks, runs `npx prisma migrate deploy` as a pre-deploy step and uses
`/api/health` as the health check. Railway provides TLS.

1. Create a project from your fork on [railway.com](https://railway.com).
2. Add a PostgreSQL service (*New → Database → PostgreSQL*).
3. Set the [environment variables](#configuration) on the app service. Point
   `DATABASE_URL` at the reference variable `${{ Postgres.DATABASE_URL }}`.
4. Deploy.
5. Seed the first admin once: open a shell on the service and run
   `npm run db:seed` with `SEED_ADMIN_PASSWORD` set.
6. Optionally attach a custom domain.

### First admin

`npm run db:seed` is idempotent. It never overwrites an existing admin or
settings changed in the app, so running it again is safe.

### Updating

Deploy the new commit and run `npx prisma migrate deploy`. On Railway a push
to the default branch does both. Only the latest commit on `main` receives
fixes, so update regularly.

## Backup and restore

Keep a copy of the database outside your hosting platform, even if the
platform makes its own backups.

```bash
pg_dump "$DATABASE_URL" --no-owner --format=custom --file=zeiterfassung_$(date +%F).dump
```

To restore into an empty database:

```bash
pg_restore --no-owner --clean --if-exists --dbname "$DATABASE_URL" zeiterfassung_YYYY-MM-DD.dump
```

Schedule the dump (a daily cron job, for example), store the file encrypted
somewhere durable, and test a restore from time to time.

## Security

To report a vulnerability, follow [SECURITY.md](SECURITY.md). Please do not
open a public issue.

- **Passwords** are hashed with argon2id, and a minimum-strength policy is
  enforced on change.
- **Login lockout** after repeated failures.
- **Password reset and invitations** (only with e-mail configured) use
  single-use links that expire after 60 minutes (reset) or 7 days (invitation);
  only a hash is stored. "Passwort vergessen" answers identically for every
  address.
- **Second factor (TOTP)** is required for admins and optional for everyone
  else, with ten one-time recovery codes. An admin can reset another person's
  second factor. If the last admin has lost both phone and codes, run
  `npm run db:reset-two-factor -- <email> --yes` on the server.
- **Sessions** use HttpOnly, Secure, SameSite=Lax cookies (Auth.js).
- **CSRF.** Mutations go through same-origin-protected server actions or
  guarded route handlers, never unauthenticated GETs.
- **Security headers** (CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy,
  Permissions-Policy) are set in [`next.config.mjs`](next.config.mjs). The CSP
  is self-only: no external CDNs, fonts or analytics. It currently allows the
  inline scripts and styles that Next.js injects.
- **Role-based access.** Employees only ever see their own data. Admin routes
  are guarded server-side and re-validate the account on every write.
- **No biometric data, no location tracking.** Each punch records its channel
  (browser, terminal). Recording a coarse device type such as "iPhone · Safari"
  is a setting that is off by default; it never stores a device identifier, an
  IP address or a location, and stays out of the payroll exports.

Keep all secrets in environment variables and never commit a real `.env`.

## Legal and data protection

[`docs/`](docs/) contains German draft documents for operators. Each is marked
`ENTWURF: rechtlich prüfen lassen` and needs review before use:

| Document | Purpose |
|---|---|
| [`datenschutzerklaerung.md`](docs/datenschutzerklaerung.md) | Privacy notice |
| [`mitarbeiter-information-art13.md`](docs/mitarbeiter-information-art13.md) | Employee information under Art. 13 DSGVO |
| [`verarbeitungsverzeichnis.md`](docs/verarbeitungsverzeichnis.md) | Record of processing activities (Art. 30 DSGVO) |
| [`verfahrensdokumentation.md`](docs/verfahrensdokumentation.md) | GoBD process documentation |

Two points to settle before going live:

- **Works council.** An electronic time-recording system is a technical device
  under §87(1) Nr. 6 BetrVG. If the company has a Betriebsrat, introducing the
  system, and later changes such as a new clock-in channel, need its agreement.
  Update the documents above when you enable a new channel.
- **Retention.** The periods overlap: ArbZG and MiLoG at least 2 years,
  social-insurance audits about 4 years, payroll and tax records up to about
  10 years. The in-app setting defaults to 4 years. Confirm the right value
  with your advisor.

## Development

### Tech stack

- [Next.js 16](https://nextjs.org) (App Router, TypeScript) as a single
  full-stack codebase
- PostgreSQL with [Prisma](https://www.prisma.io)
- [Auth.js v5](https://authjs.dev) (credentials, JWT sessions) with argon2id
- [Zod](https://zod.dev) validation on every server action and route
- Tailwind CSS, Recharts, pdf-lib
- Vitest and Playwright

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server on port 3000 |
| `npm run build` | Production build |
| `npm run start` | Run the production build |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | End-to-end tests (Playwright) |
| `npm run typecheck` | TypeScript type check |
| `npm run lint` | ESLint |
| `npm run prisma:migrate` | Create and apply a migration during development |
| `npm run db:seed` | Seed the admin, plus demo employees with `SEED_DEMO=true` |
| `npm run db:reset-two-factor -- <email> --yes` | Reset a person's second factor (without `--yes` it only shows what would change) |

There is deliberately no script that resets the database. To drop it, check
`DATABASE_URL` and run `npx prisma migrate reset --force` by hand.

### Project structure

```
prisma/                 schema, migrations, seed
e2e/                    Playwright tests
docs/                   feature reference and draft legal documents
src/
  config/brand.ts       name, logo and colours of this deployment
  app/                  routes (App Router): (app)/ for employees and admins,
                        terminal/ for entrance terminals, api/
  components/           UI, layout, calendar
  lib/
    time/               pure calculation module: timezone, schedule, day,
                        breaks, vacation, compliance
    timesheet.ts        boundary between database and calculation
    absences.ts         vacation, sick leave and other absences
    holidays.ts         public holidays per Bundesland and year
    exports/            CSV, PDF and report builders
    audit.ts            append-only audit trail
    ...                 one service module per area
```

All working-time, holiday and vacation maths lives in `src/lib/time/`, which
has no framework or database dependencies. Overtime and vacation-day counting
share it, so they cannot diverge.

### Testing

Unit tests cover the calculation module, where correctness matters most:
over-long days, short breaks, rest periods, vacation across weekends and
holidays, half-days and per-schedule holiday handling.

```bash
npm test
```

End-to-end tests drive a production build in Chromium against a real
PostgreSQL. They cover sign-in with the second factor, clocking, leave requests
and approval, corrections with version history, exports and access control.
They change data, so run them on a fresh, seeded database:

```bash
npx prisma migrate deploy
SEED_DEMO=true npm run db:seed
npm run build
npx playwright install chromium   # once
npm run test:e2e                  # starts the app on port 3123 itself
```

The e2e run starts the app with e-mail switched on (`SMTP_URL` and `MAIL_FROM`
set by `playwright.config.ts`) and one spec plays the mail server with a small
in-process SMTP sink (port 3125, `E2E_SMTP_PORT` to change it). Until that spec
runs, mails of earlier specs find no server; that is logged and harmless.

CI runs both suites on every pull request.

## Contributing

Bug reports, fixes and improvements are welcome. Read
[CONTRIBUTING.md](CONTRIBUTING.md) first; for anything larger than a small fix,
open an issue so the approach can be agreed before you write code.

## License

[GNU Affero General Public License v3.0 or later](LICENSE). You may use, modify
and self-host the software freely. If you offer a modified version to others
over a network, you must make your changes available under the same license.

The software comes without any warranty.
