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
- [Payroll export](#payroll-export)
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
  **Pausen bestätigen** (admin, under Alle Zeiten) is for periods where the
  deduction is wrong because no break was taken, for example a backfill that
  never recorded one: pick one person and a past range, review every shift the
  deduction hit, and confirm "keine Pause" for the ticked ones in one audited
  step. Each shift gets the same per-entry flag the single editor sets, closed
  months are skipped, and the whole run can be undone. The §4 ArbZG hint stays:
  a confirmed shift over 6 h is still reported, as the employer owes the break.
- **Overtime account** (Arbeitszeitkonto) per person with audited bookings.
- **Absences**: vacation, sick leave and eleven further kinds, with approval
  and personal and team calendars.
- **Calendar feed and read API**: a secret iCal URL per person and a token
  API. They show who is absent and for how long, never why.
- **E-Mail (optional)**: password reset for employees, invitations for new
  accounts, and notifications about approved or rejected requests and the leave
  notice. Off until an SMTP server or Microsoft 365 is configured, in the admin
  area or through environment variables.
- **Notifications**: an in-app inbox with a bell, fed by one event layer that
  also drives the mails. Every person chooses per kind: in the app, by mail at
  once or in a daily digest. Administrators can also follow any audited action.
  Reminders and the digest run from a scheduled job.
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

### Substitutes (Vertretung)

A leave request or sick-leave entry can name a substitute, a colleague who
covers for the absent person. Under *Einstellungen › Vertretung bei Abwesenheit*
the administration chooses one of three policies for vacation:

- `required` (*Pflicht bei Urlaub*): a vacation request needs a substitute.
- `optional`: the substitute may stay empty.
- `off`: the field is hidden and no substitute is stored.

Each employee can set a standard substitute under *Mein Konto*; it is
pre-selected on leave requests and entered on sick leave. The substitute is
notified with the dates only, never with the kind of absence or a sick note.
When a person is deactivated, they are removed from every substitution that
has not ended, and the absent person is asked to choose a new one.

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
| `MAIL_GRAPH_TENANT_ID`, `MAIL_GRAPH_CLIENT_ID`, `MAIL_GRAPH_CLIENT_SECRET` or `MAIL_GRAPH_CERTIFICATE` | no | Send e-mail through Microsoft Graph instead of SMTP (with `MAIL_FROM` and `AUTH_URL`): tenant (GUID or domain), application (client) ID, and exactly one of a client secret or a certificate (PEM with the private key and the certificate, real newlines or `\n`). `SMTP_URL` and `MAIL_GRAPH_*` exclude each other; see [Microsoft 365 (Graph)](#microsoft-365-graph). |
| `AUTOREPLY_PROVIDER` | no | `graph` (Microsoft 365) or `google` (Google Workspace) switches the out-of-office reply on from the environment; `off` or unset leaves it to the app settings. Setting any `AUTOREPLY_*` variable hands the whole block to the environment. See [Out-of-office reply and forwarding](#out-of-office-reply-and-forwarding-optional). |
| `AUTOREPLY_GRAPH_TENANT_ID`, `AUTOREPLY_GRAPH_CLIENT_ID`, `AUTOREPLY_GRAPH_CLIENT_SECRET` or `AUTOREPLY_GRAPH_CERTIFICATE` | no | Microsoft 365 for the out-of-office reply, same format as `MAIL_GRAPH_*`. When none of them is set, the `MAIL_GRAPH_*` values are used (one app registration). |
| `AUTOREPLY_GOOGLE_SERVICE_ACCOUNT` | no | The JSON key of a service account with domain-wide delegation for `https://www.googleapis.com/auth/gmail.settings.basic`. |
| `AUTOREPLY_FAKE` | no | `1` with `AUTOREPLY_PROVIDER=fake` only for the end-to-end tests. It writes to memory and reaches no mailbox. **Never in production.** |
| `CRON_SECRET` | no | At least 32 characters. Switches on the scheduled job (reminders, daily digest) at `POST /api/cron/notifications`; see [Notifications](#notifications-schedule-optional). Without it the endpoint answers 404 and only the in-app inbox and immediate mails work. |
| `SETTINGS_ENCRYPTION_KEY` | no | Key for the SMTP password or Graph secret saved in the admin area: base64, at least 32 bytes (`openssl rand -base64 32`). Without it the key is derived from `AUTH_SECRET`, so changing `AUTH_SECRET` means entering the SMTP password or Graph secret again. A malformed value stops the server at start-up. |
| `SMTP_ALLOW_LOCAL` | no | `true` lets the admin form use a mail server on the same machine (loopback). Off by default; set by the e2e run. Link-local and cloud metadata addresses are never allowed. |
| `CLIENT_IP_HEADER` | no | Header your reverse proxy *sets* to the client IP, used by the login throttle. Default `x-real-ip`; use `cf-connecting-ip` behind Cloudflare. |

Working-time rules, break policy, holidays, retention and terminals are
configured in the app under *Einstellungen*.

### E-mail

There are two ways to switch e-mail on, and the environment always wins:

- **Environment variables** (`SMTP_URL` or `MAIL_GRAPH_*`, `MAIL_FROM`,
  `AUTH_URL`): the usual choice for open source deployments. As soon as
  `SMTP_URL`, `MAIL_FROM` or any `MAIL_GRAPH_*` is set, the whole mail setup
  comes from the environment and the tab
  *Einstellungen → E-Mail* shows it read-only (it never mixes in values saved in
  the app, even if the environment is incomplete).
- **In the app**: with none of them set, an administrator picks SMTP or
  Microsoft 365 (Graph) and enters server, port, encryption, user, password and
  sender (or the Graph fields) under *Einstellungen → E-Mail*
  and can send a test mail to their own address first. `AUTH_URL` is still
  required, because every link in a mail uses it. The password is stored
  encrypted (AES-256-GCM) and is never shown again. The other administrators
  get a short mail whenever the settings change. Ports are limited to 25, 465,
  587 and 2525; the host name is resolved first and the connection goes to the
  checked address. Loopback needs `SMTP_ALLOW_LOCAL=true`; link-local and
  metadata addresses are always refused.

#### Microsoft 365 (Graph)

Exchange Online switches SMTP AUTH with a password off by default at the end of
2026, so Microsoft 365 tenants should send through Graph (app-only `sendMail`).
It needs no mailbox password and works with a shared mailbox as sender.

1. Use an app registration in the tenant. The one used for single sign-on works
   if you copy its tenant and application ID; a separate one keeps the mail
   permission apart.
2. Allow it to send as the sender mailbox only: in Exchange Online, assign the
   role *Application Mail.Send* to the app, scoped to that mailbox
   ([RBAC for Applications](https://learn.microsoft.com/exchange/permissions-exo/application-rbac)).
   Do not also grant **Mail.Send** with admin consent in Entra: that grant
   covers every mailbox in the tenant.
3. Certificate (recommended; needed where new client secrets are blocked):

   ```bash
   openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 730 -subj "/CN=Zeiterfassung Mail"
   ```

   Upload `cert.pem` to the app registration. Put key and certificate together
   (`cat key.pem cert.pem`) into `MAIL_GRAPH_CERTIFICATE` or the form field. The
   key must be RSA and unencrypted. *Einstellungen → E-Mail* shows the
   certificate's SHA-1 thumbprint and expiry date and warns 30 days before it
   ends. Alternatively use a client secret (`MAIL_GRAPH_CLIENT_SECRET`).
4. Set `MAIL_FROM` to the sender mailbox, e.g.
   `Zeiterfassung <no-reply@firma.de>`, and send a test mail.

*Einstellungen → Anmeldung* shows how single sign-on is set up (providers, the
callback URLs to register, `AUTH_URL`). It is read-only: single sign-on is still
configured through the environment, below.

### Notifications: schedule (optional)

Every person has an inbox (the bell in the header) and chooses per kind of
message whether it also comes by mail, at once or in a daily digest. The inbox
and immediate mails need nothing more. **Reminders** (open time entry, Minijob
recording deadline, requests waiting for a decision, remote clock-outs to
review), **retry of failed mails** and the **daily digest** need something to
call the job now and then:

```bash
curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" "$AUTH_URL/api/cron/notifications"
```

Set `CRON_SECRET` (at least 32 random characters) on the app and run that call
about every 10 minutes. On Railway, add a second service with the cron schedule
`*/10 * * * *` and the `curl` above as its start command, with `CRON_SECRET` and
`AUTH_URL` referenced from the app service. Running it more often or twice at once is safe: reminders
are deduplicated per day and the digest goes out once a day. *Einstellungen,
Benachrichtigungen* shows when the job last ran, so a missing scheduler is
visible.

### Out-of-office reply and forwarding (optional)

When an absence is approved, the app writes an **out-of-office reply** into the
employee's mailbox and, if the employee chose it, **forwards new mail** to the
substitute while the absence runs. The app switches both on and off by itself,
so nobody has to remember. It needs the scheduled job of
[Notifications](#notifications-schedule-optional) to remove forwarding rules on
time, so set that up first.

- **Per person:** each employee switches the reply on under *Mein Konto*. The
  administrator can make it the default for everybody instead (it stays
  switchable). Language, the widest group outside the company, and a short
  note line are chosen there too.
- **Which absences:** all kinds the administrator enables, apart from hour-based
  entries. Sick leave and other sensitive kinds (sick child, maternity
  protection, parental leave, care) **always** get a neutral text that does not
  name the kind of absence. Vacation may be named as vacation.
- **Never overwritten:** a reply that someone set by hand in the mailbox is left
  alone. The app shows the state *manuell* and does nothing more.
- **Forwarding:** on the leave or sick-day form a box *forward mail to the
  substitute* is ticked by default; the employee or an administrator can switch
  it off per absence. It goes only to an address in an allowed domain (default:
  the domain of the sender address, `MAIL_FROM`). The original mail stays in the
  inbox. The rule is created when the absence starts and deleted when it ends or
  is cancelled, by the scheduled job, at most about ten minutes late. If the job
  stops, the status page of the administrator warns after an hour.
- **Status:** *Einstellungen → Abwesenheitsnotiz* shows the connection, the rules
  and texts with a live preview, and one line per employee with the next block,
  the state, the forwarding target and a button to synchronise now.

#### Microsoft 365 (Graph)

The app uses the Graph calls `mailboxSettings` (automatic replies, scheduled)
and `mailFolders/inbox/messageRules` (the forwarding rule). Both need the
application permission **MailboxSettings.ReadWrite**, which is the same for
every mailbox in the tenant unless it is restricted. Restrict it with *RBAC for
Applications* in Exchange Online, to the staff who use the app. Do not grant
it tenant-wide in Entra: an Entra grant adds to the RBAC scope and is not
limited by it.

1. Use the app registration of the mail section above (or set
   `AUTOREPLY_GRAPH_*`). Its certificate or secret is reused.
2. In Exchange Online PowerShell, register the service principal and assign the
   role, limited to the staff. Use an administrative unit that contains exactly
   the employees, or a management scope:

   ```powershell
   New-ServicePrincipal -AppId <client-id> -ObjectId <enterprise-app-object-id> -DisplayName "Zeiterfassung"
   New-ManagementRoleAssignment -App <client-id> -Role "Application MailboxSettings.ReadWrite" -RecipientAdministrativeUnitScope <admin-unit-id>
   # or, instead of the administrative unit:
   New-ManagementRoleAssignment -App <client-id> -Role "Application MailboxSettings.ReadWrite" -CustomResourceScope <management-scope>
   ```

3. Changes can take 30 minutes to 2 hours to apply. Use *Verbindung testen* on
   the settings page: it reads the administrator's own mailbox and changes
   nothing.
4. Forwarding to addresses outside the company may be blocked by the outbound
   spam policy of Defender for Office 365, whatever the app does. Forwarding
   inside the tenant is not affected.

#### Google Workspace

Google Workspace gets the automatic reply only (the Gmail vacation setting),
through a service account with domain-wide delegation for
`https://www.googleapis.com/auth/gmail.settings.basic`, set in the Google Admin
console. Put the JSON key into `AUTOREPLY_GOOGLE_SERVICE_ACCOUNT` or the settings
form. Forwarding is not supported for Google yet.

#### Environment wins as a whole

If any `AUTOREPLY_*` variable is set, the connection comes only from the
environment and the settings page shows it read-only, with the names of the
variables that are set. Values saved in the app are then not used. Nothing is
mixed.

#### Privacy

The mail provider receives the dates, the day of return, the name of the
employee, the name and address of the substitute and the text of the reply. It
never receives the kind of absence, a note, or whether a sick note exists.
Forwarding passes every new mail of the absence to the substitute, including
private mail if private use is allowed, so forwarding is chosen per absence and
the employee is told what it means. Mention both in the notice under Article 13
GDPR, and inform the works council before forwarding is switched on.

This feature has not been tested against a real Microsoft 365 or Google
Workspace tenant yet; the end-to-end tests use an in-memory provider.

### Single sign-on (optional)

Employees can sign in with their company account: Microsoft Entra ID, Google
Workspace, or any OpenID Connect provider. Nothing changes until you set the
variables for a provider. Password login and the second factor keep working
next to it.

The rules do not change with SSO:

- **SSO never creates accounts.** An administrator creates the person first.
  SSO signs in only active accounts that already exist; everyone else gets the
  same generic message, and the reason is written to the audit log only.
- **The provider's subject identifies the person** after the first login.
  E-mail addresses change hands, so an address is used once, for the first link,
  and never again.
- **Administrators are never linked by e-mail address.** They link manually
  under *Mein Konto*. Employees are linked automatically on their first SSO
  sign-in, by a verified address that matches exactly one account.
- **Deactivated accounts are refused**, even with a valid provider login.
- **SSO sessions end after `AUTH_SSO_SESSION_HOURS`** (default 12), whatever
  *Angemeldet bleiben* says.
- The app requests the scopes `openid email profile` only. It calls no Microsoft
  Graph or Google Workspace API.

Each provider is enabled by setting all of its variables. The callback URL to
register at the provider is `<AUTH_URL>/api/auth/callback/<id>`:

| Provider | `<id>` | Variables |
|---|---|---|
| Microsoft Entra ID | `microsoft-entra-id` | `AUTH_MICROSOFT_ENTRA_ID_ID`, `AUTH_MICROSOFT_ENTRA_ID_SECRET`, `AUTH_MICROSOFT_ENTRA_ID_ISSUER` |
| Google Workspace | `google` | `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_GOOGLE_HD` |
| Any OIDC provider | `oidc` | `AUTH_OIDC_ID`, `AUTH_OIDC_SECRET`, `AUTH_OIDC_ISSUER`, optional `AUTH_OIDC_NAME` (button label, default `SSO`) |

Optional: `AUTH_SSO_SESSION_HOURS` (1 to 720, default 12).
[`.env.example`](.env.example) lists all of them, commented out.

**Microsoft Entra ID**

1. Register an app in your tenant with the platform *Web* and the redirect URI
   above. Create a client secret.
2. Use the tenant GUID in the issuer, `https://login.microsoftonline.com/<tenant-guid>/v2.0`.
   `common`, `organizations` and `consumers` are refused at start-up, because
   they accept accounts from other tenants.
3. Set *Assignment required* on the enterprise application and assign the
   employees. This is strongly recommended: without it, a guest from another
   organisation can sign in if an administrator created an account with their
   address.
4. Enforce MFA for the app with Conditional Access. The app does not ask for its
   own authenticator code on an SSO sign-in.

**Google Workspace**

1. Create an OAuth client of type *Web application* with the redirect URI above.
2. Set the user type of the consent screen to *Internal*.
3. `AUTH_GOOGLE_HD` is required: your Workspace domain, e.g. `firma.de`. Every
   login must carry a matching `hd` claim and a verified address.
4. Enforce 2-Step Verification in the Workspace admin console.

**Any OIDC provider** (Keycloak, Okta, Authentik, …)

The provider must support the authorization code flow with PKCE, and must send
`sub`, and `email` with `email_verified: true` for the first link. The issuer
must be `https://` (plain `http://` only for a loopback test server). Enforce MFA
at the provider.

**Railway:** add the variables to the app service, then redeploy. The identity
provider's origin is written into the Content-Security-Policy at build time, so
a redeploy (rebuild) is required after every change to the SSO variables. Use
`https://<your-domain>/api/auth/callback/<id>` as the redirect URI, and set
`AUTH_URL` to the same domain.

**Rollout on an existing installation**

1. Check that each employee's address in the app equals their address at the
   provider. The first link uses it once.
2. Set the variables and redeploy. With no variables set, nothing changes.
3. Employees: the first SSO sign-in links the account automatically. Their
   password, second factor and existing sessions keep working.
4. Administrators: sign in with password and second factor, open *Mein Konto*,
   and choose *Verknüpfen* under *Anmeldung mit …*.
   Administrators still need the app's second factor set up: without it, an
   administrator acts as an employee, whichever way they signed in.
5. Optional, once everyone is linked: under *Einstellungen*, switch on
   *Passwort-Login nur für Administration*. Then only administrators can sign in
   with a password (the break-glass path). Employees who have not signed in
   through SSO yet must do so first, which links them.

**Rollback:** unset the variables and redeploy. Links stay in the database and
the buttons disappear. The admin-only password setting is ignored while no
provider is configured, so a rollback cannot lock anyone out.

**Removing a link:** on the user's page under *Mitarbeitende*, *Verknüpfung
lösen*. The next SSO sign-in is then treated as a first login again.

### Branding

Everything that identifies an organisation lives in
[`src/config/brand.ts`](src/config/brand.ts): product name, meta description,
logo, the © line on the login page and the two brand colours used by Tailwind
and the PDF export. To rebrand, edit that file and put your logo in `public/`.
The company name printed on reports is a separate setting under
*Einstellungen*.

## Payroll export

The monthly payroll export lives under *Lohnexport*. The target, the wage types
and the absence mapping are set under *Lohnexport › Einstellungen*; the export
itself is on the first tab, one month at a time.

**Contains:** per person and month, the worked hours of employees paid by the
hour (Personalnummer and *Stundenlohn* set on the person), the overtime payout
of the month, and the absence days or hours per kind from approved requests.
Hours are the figures of the monthly report.

**Does not contain:** surcharges (night, Sunday, holiday), cost centres, master
data, attendance hours of salaried staff, or the switch from K to K6 after six
weeks of sickness.

**Targets:**

- *DATEV LODAS*: one ASCII file per Mandant and month, sectioned.
- *DATEV Lohn und Gehalt*: one ASCII file per Mandant and month, plus a static
  INI layout file for the import setup.
- *Lohnarten-CSV*: configurable columns, delimiter, header and encoding; the
  preset *Lexware lohn+gehalt* fixes them.
- *Monatsübersicht*: one CSV row per person for checking or manual entry. It is
  not an import file.

**Preconditions.** The preview lists every blocking problem; while one exists
the download answers 409 and shows the same list.

- The month is in the past and closed for each included person (Monatsabschluss).
- Each included person has a Personalnummer that the target accepts. DATEV
  without *betriebliche Personalnummer* needs digits only, no leading zero.
- No absence request of the month is still pending, and no entry of the month
  is open or longer than 16 hours.
- Every wage type and absence key that occurs in the month is set. DATEV needs
  Beraternummer and Mandantennummer.

**Not verified against a real import** (see the notes shown in the settings):

- The LODAS `as_kal` keys are not preset; the tax advisor supplies them.
- The LODAS `[Entfernen]` section is assumed to cover the person's movements
  of the month. It has never been imported.
- The field name for the betriebliche Personalnummer in LODAS
  (`pnr_betriebliche#psd`) is inferred from other DATEV tables.
- The Lohn und Gehalt file is assumed to be Windows-1252; DATEV's specification
  does not say.
- Lexware publishes only the field list. The header line and the encoding of the
  preset are assumptions.

**Adding a target:** implement `PayrollTarget` in a new module under
`src/lib/exports/payroll/targets/`, add tests next to it with exact expected
output, and register it in `registry.ts` (its id also goes into
`PAYROLL_TARGET_IDS` in `settings.ts`).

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
6. Optionally attach a custom domain. Then set `AUTH_URL` to it and register
   the SSO callback URLs, if you use [single sign-on](#single-sign-on-optional).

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

A dump holds the SMTP password or Graph secret saved in the admin area only as
ciphertext. After a restore on another host, set the same
`SETTINGS_ENCRYPTION_KEY` (or the same `AUTH_SECRET` if you have no dedicated
key), or enter the password or secret again; *Einstellungen → E-Mail* tells you
when the stored one cannot be read.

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
- **Single sign-on** (optional, see above) signs in only existing, active
  accounts and links by the provider's subject. SSO sessions expire after
  `AUTH_SSO_SESSION_HOURS`. The identity provider must enforce MFA.
- **CSRF.** Mutations go through same-origin-protected server actions or
  guarded route handlers, never unauthenticated GETs.
- **Security headers** (CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy,
  Permissions-Policy) are set in [`next.config.mjs`](next.config.mjs). The CSP
  is self-only: no external CDNs, fonts or analytics. It currently allows the
  inline scripts and styles that Next.js injects, and `form-action` additionally
  allows the origins of the enabled identity providers.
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

The single sign-on spec (`e2e/14-sso.spec.ts`) needs no extra step. It starts
[oauth2-mock-server](https://github.com/axa-group/oauth2-mock-server) itself on
port 9100 (`E2E_SSO_PORT` to change it) and plays the generic OIDC provider.
`playwright.config.ts` passes the matching `AUTH_OIDC_*` and `AUTH_URL` to the
app it starts, so the app is reached as `http://localhost:3123` in that spec.
Because the provider is registered when the app starts, an app you started
yourself (Playwright reuses a running server outside CI) must have been started
with the same variables, or the SSO spec fails.

The e2e run starts the app with e-mail switched on (`SMTP_URL` and `MAIL_FROM`
set by `playwright.config.ts`) and one spec plays the mail server with a small
in-process SMTP sink (port 3125, `E2E_SMTP_PORT` to change it). Until that spec
runs, mails of earlier specs find no server; that is logged and harmless.

It also starts a second app on port 3126 (`E2E_APP_PORT`) without `SMTP_URL` and
`MAIL_FROM` and with `SMTP_ALLOW_LOCAL=true`, on the same database. The spec
`e2e/16-mail-settings.spec.ts` sets mail up in the form there, against a sink on
port 2525 (`E2E_APP_MAIL_PORT`, one of the ports the form accepts).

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
