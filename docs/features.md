# Features in detail

The [README](../README.md#features) lists what the app does. This page
describes how each part behaves, for operators deciding whether it fits and for
contributors who need to know the rules before changing them.

The user interface is German, so German terms appear here as they do on screen.

- [Recording time](#recording-time)
- [Corrections and the audit trail](#corrections-and-the-audit-trail)
- [Working-time rules (ArbZG)](#working-time-rules-arbzg)
- [Automatic break deduction (Pausenautomatik)](#automatic-break-deduction-pausenautomatik)
- [Overtime account (Arbeitszeitkonto)](#overtime-account-arbeitszeitkonto)
- [Absences](#absences)
- [Calendar feed and read API](#calendar-feed-and-read-api)
- [E-mail](#e-mail)
- [Leave account](#leave-account)
- [Public holidays](#public-holidays)
- [Month closing (Monatsabschluss)](#month-closing-monatsabschluss)
- [Administration and statistics](#administration-and-statistics)
- [Exports](#exports)
- [Data protection (DSGVO)](#data-protection-dsgvo)

## Recording time

Employees clock in and out and start and end breaks in the browser, with a live
"today" status. Timesheets show worked time, breaks and overtime
(Gleitzeitsaldo) by day, week or month.

**Entrance terminals.** A tablet registered under *Verwaltung → Terminals*
shows a rotating QR code. The code changes every 30 seconds and is accepted for
at most 90 seconds; scanning it with a phone records the punch.

**PIN punch.** Staff without a smartphone can punch at the terminal by tapping
their name and entering a six-digit PIN. This is switched on per terminal.
Wrong PINs lock the account for 15 minutes, and a terminal with many failures
is locked for 15 minutes as well.

Every punch records how it arrived: browser, or QR / PIN together with the
terminal.

**Remote punches.** A day that was closed by a clock-out from the web app and
ran over its Soll by more than a configurable threshold is flagged for an admin
to look at. Nothing is blocked; the admin marks the day as checked, and that
is audited. A threshold of 0 switches the check off.

**Long entries.** An entry of more than 16 hours is refused and flagged, since
it is almost always a forgotten clock-out.

**Minijob accounts.** For accounts marked as Minijob, the app watches the
recording deadline of §17(1) MiLoG: begin, end and duration must be on record
by the end of the seventh calendar day after the work was done. Entries are
shown as *Frist läuft*, *Frist abgelaufen* or *verspätet erfasst*.

## Corrections and the audit trail

Recorded times are never overwritten. A correction creates a new version linked
to the original, goes through an approval workflow, and every change is written
to an append-only audit trail. The version history of a corrected entry can be
viewed in the app.

Employees always correct *working time* and state whether, and when, they took
a break. The approver sees the entry before and after.

**Four eyes.** An admin cannot decide their own requests as long as another
admin can act. A company with a single admin has nobody else, so it stays
possible there, and the log marks it as a self-approval.

## Working-time rules (ArbZG)

The app checks:

- the daily maximum,
- mandatory breaks (§4 ArbZG),
- the 11-hour rest period,
- Sunday and holiday work,
- a stricter profile for minors, including the weekly cap of the JArbSchG.

Violations are shown as hints and counted on the dashboard. Recording is never
blocked, because §16(2) ArbZG wants the time actually worked on record.

**Date-effective rules.** The break policy, the rule profiles and a person's
exemption from the automatic break apply from a chosen day. Earlier days keep
the rules they were rated with, so settled months never change.

## Automatic break deduction (Pausenautomatik)

A configurable fixed break is applied when a break was started but never ended,
or when no break was recorded at all on a day that requires one (§4 ArbZG).

- The deduction is *sliding*: it never takes the day below the threshold that
  made the break owed.

  | Worked | Counted | |
  |---|---|---|
  | 6:05 h | 6:00 h | full 30 min from 6:30 h |
  | 9:40 h | 9:00 h | full 45 min from 9:45 h |

- A shift confirmed as worked without a break is not deducted at all. The §4
  hint stays.
- It is computed per *shift*, so a shift across midnight is covered too.
- The recorded punches are never rewritten. The deduction is derived at
  calculation time, reported as its own figure, and raises a hint asking for a
  correction.

**Exemptions.** Individual accounts can be exempted from the automatic
deduction. This is meant for contracts whose daily target is at or below the
six-hour threshold, where an occasional overrun would otherwise cost 30 minutes
nobody meant to deduct. A break that was started and never ended is still
settled, and the §4 hint stays.

## Overtime account (Arbeitszeitkonto)

Each person has a running balance since a start month, plus audited bookings:
opening balance, payout, forfeiture and corrections. A booking is reversed by a
counter-booking, never edited.

Optional upper and lower limits flag accounts; nothing is booked automatically.
The monthly exports show the carry-in, the bookings and the closing balance.

## Absences

- **Vacation requests**, including half-days. Retroactive requests need a
  reason and are marked „nachträglich“.
- **Sick days**, with a one-click „AU liegt vor“ that credits overlapping leave
  back at once (§9 BUrlG).
- **Personal and team calendars.**

Further kinds go through the same approval flow:

| Kind | Effect |
|---|---|
| Sonderurlaub, Fortbildung, Dienstreise, Bildungsurlaub, Ehrenamt / Behörde | Credited. Sonderurlaub, Fortbildung and Ehrenamt / Behörde can also be taken by the hour, e.g. a doctor's visit under §616 BGB. |
| Freizeitausgleich | Drawn from overtime. |
| Unbezahlter Urlaub, Elternzeit, Mutterschutz, Kind krank, Pflege | Soll dropped. |

**How an absence counts.** An approved absence *credits* the day's Soll rather
than reducing it. A holiday therefore comes out level instead of as a day of
undertime, the month's Soll still states the contract, and the credit is
reported as its own column (Saldo = Ist + Abwesenheit − Soll). A day on which
somebody was sent home ill part-way through is topped up by exactly the hours
they missed.

**Retroactive correction.** An admin can change an absence already on file (its
dates, its type (Urlaub ↔ Krankheit), half-day edges and AU flag) or withdraw
it. A withdrawn absence is kept as `CANCELLED`, never deleted. The consumed
leave days are recomputed from the corrected range with any §9 credits
re-derived, so a holiday cut short by illness leaves the leave account correct.
A reason is mandatory and every change is audited.

## Calendar feed and read API

Team absences can leave the app as a calendar subscription (iCal) or through a
read-only API. Both are built to be safe to leak to colleagues: they say THAT
and HOW LONG someone is absent, never WHY.

**What they contain.** Per event: the person's name, the period (whole days)
and the label „abwesend“. Never the absence type, the note, the AU flag, hours
or status, so sickness, care leave and maternity protection cannot be told
from any other absence. Only approved, day-based absences of active people are
included (hour-based ones are left out), from 30 days back to 12 months ahead.
Absences of one person that overlap or directly follow each other and carry the
same label are merged into one event, so a boundary does not reveal a change of
type. Half days are not marked. Event ids are hashes, not database ids.

**Calendar feed.** Under „Mein Konto“ → „Kalender abonnieren“ a person creates
their secret feed URL (`/api/kalender/<token>.ics`) for Outlook, Google
Calendar or a phone. The URL is shown once, works like a password and can be
renewed (the old one stops working at once) or removed. Only a hash of the
token is stored. Who gets what is decided at every request, not when the URL
was created: the owner must be active; administrators get the team, employees
only their own absences unless „Mitarbeitende erhalten den Team-Kalender“ is on
(Einstellungen → Kalender-Abo und Schnittstelle).

**Read API.** `GET /api/v1/absences?from=YYYY-MM-DD&to=YYYY-MM-DD` with
`Authorization: Bearer <token>` returns `{ from, to, absences: [{ name, start,
end, label }] }` for the team, at most 366 days at a time. Tokens are created
by administrators under Einstellungen → API-Zugänge, shown once and valid
while their owner is an active administrator. Revoking deletes the token.

**„Urlaub“ label.** Off by default. With „Urlaub im Kalender als ‚Urlaub‘
benennen“ on, vacation says „Urlaub“ and every other type still says
„abwesend“. Colleagues can then infer that an „abwesend“ entry is not vacation,
so agree this with the Datenschutzbeauftragte and the Betriebsrat first.

**For operators.** The feed leaves the application: the calendar provider of
each subscriber (Microsoft, Google, …) stores and processes it. Account for
that in your Verarbeitungsverzeichnis and inform employees (Art. 13 DSGVO).
Token creation, renewal and removal and both settings are in the audit log;
the Art. 15 export lists a person's tokens (never the hash), and anonymisation
deletes them.

## E-mail

Mail is optional. It is on when `SMTP_URL` (or the `MAIL_GRAPH_*` variables for
Microsoft 365), `MAIL_FROM` and `AUTH_URL` are set (see
`.env.example`), or when an administrator has set it up in the app (see below)
and `AUTH_URL` is valid; otherwise the app behaves exactly as without it, the
login page shows no „Passwort vergessen?“ link and „Mitarbeitende anlegen“
requires a password. Mails are plain German text. Sending never blocks or fails an action:
it happens after the change has been saved, and a failure is only logged (error
codes, no addresses or content).

**Password reset.** `/passwort-vergessen` takes an e-mail address and always
answers the same way, whether or not an account exists; the lookup, the token and
the mail happen after the response, so the timing tells nothing either. Only
active accounts that have a password get a mail. A person gets at most one
reset link per five minutes, and one source address (IP) may make ten requests
per 15 minutes; further requests send nothing.

**Single-use links.** A link (`/passwort-setzen/<token>`) carries 256 random
bits; only its SHA-256 is stored (table AccountToken, separate from the
long-lived access tokens). A reset link is valid for 60 minutes, an invitation
for 7 days. Setting the password claims the link in the same transaction, so it
works once. The same transaction ends all sessions of the account, clears the
login lockout and throttle counters and deletes the person's other pending
links. The second factor is not touched. The page sends no Referer header.

**Invitations.** With mail on, the password field of „Neue:n Mitarbeiter:in
anlegen“ is optional. Left empty, the account is created without a usable
password and the person receives an invitation; they cannot sign in before they
set one. An admin can also send a link from the person's page („Einladung /
Reset-Link senden“): an invitation if there is no password yet, otherwise a
reset link. An admin-set password remains possible.

**Notifications.** Sent to the person only if the account is active and not
anonymised: vacation and other absence requests that were approved or rejected;
correction requests that were approved or rejected, with the decision note; the
leave notice („Hinweis erstellen“) with the PDF letter attached. Sick-leave
absences (also „Kind krank“) never produce a mail, and no mail carries sick-leave
details.

**Mails of the notification layer.** The mails above are the "immediate" channel
of the notifications described under Benachrichtigungen. Whether a kind is mailed,
and when, is each person's own choice there.

**Audit log.** `user.invite.sent`, `user.invite.accepted`,
`user.password.reset.request` (self-service or by an admin) and
`user.password.reset.self`.

**Setting mail up in the app.** *Einstellungen → E-Mail* has a „Versandart“:
SMTP, or Microsoft 365 (Graph) with tenant, application ID and a certificate or
client secret (the page shows the certificate's thumbprint and expiry and warns
30 days ahead). For SMTP the form takes server,
port (25, 465, 587 or 2525), encryption (STARTTLS, TLS, or none for the internal
network only), user, password and sender; both have a switch „E-Mail-Versand aktiv“ and
the button „Testmail senden“. The test goes to the signed-in administrator's own
address, uses the values currently in the form without saving them, and answers
in plain categories (not reachable, timeout, TLS error, login refused, missing Mail.Send
permission, sender refused), never with the server's reply; five tests per ten minutes per
administrator. The password or secret is encrypted at rest, never shown again, and left
unchanged when the field stays empty (for SMTP „Passwort entfernen“ deletes it). When
`SMTP_URL`, `MAIL_FROM` or a `MAIL_GRAPH_*` variable is set, the environment wins as a whole: the tab shows
its values read-only and the stored settings are not used. If the key
(`SETTINGS_ENCRYPTION_KEY`, otherwise derived from `AUTH_SECRET`) has changed,
the tab says the password cannot be read and mail stays off until it is entered
again. After every change the other active administrators get a short mail.
The audit log has `settings.mail` (transport, server, port, encryption, user or
tenant, application ID, credential type, sender, whether the password or secret
changed, never the secret) and `settings.mail.test`.

**Anmeldung.** *Einstellungen → Anmeldung* lists Microsoft Entra ID, Google
Workspace and OIDC with status, tenant or domain or issuer, the callback URL to
register (with a copy button), the number of linked accounts, `AUTH_URL`
(with a warning when the page is opened under another address),
`AUTH_TRUST_HOST` and the SSO session length. It is read-only and shows no
secret; the policy „Passwort-Login nur für Administration“ is on this tab.

**For operators.** The mail provider (SMTP provider or Microsoft 365) is a processor: sign a data processing
agreement and list it in your Verarbeitungsverzeichnis. Mail travels through
the provider and the recipients' mailboxes, so keep the mailbox of each account
under the person's control (`SPF`/`DKIM` for the sender domain help against
spoofed reset mails).

## Benachrichtigungen

One event layer feeds the in-app inbox, the immediate mails, the daily digest
and the reminders. Text is rendered when it is shown, from the kind and the row it
points at, never frozen at creation; a deleted or anonymised target shows a
neutral line. The notification rows hold small facts only (a day, a year, a
count), never free text such as notes, reasons or decision notes.

**Inbox.** The bell in the header shows the unread count for every role (no
polling, it updates with each page). `/benachrichtigungen` lists the 100 newest
items, unread ones highlighted. Opening an item marks it read and goes to the page
where the person acts; the link is always an internal path. „Alle als gelesen
markieren“ and, for administrators, a filter by category. Items that ask for
action (a new vacation, absence or correction request) resolve themselves for
every administrator as soon as the request is approved, rejected or withdrawn
(they are shown greyed as „erledigt“). The navigation badges stay.

**Personal kinds** (to the person an action is about): absence decided
(`absence.decided`), absence cancelled or entered or changed by an administrator
(`absence.cancelled`, `absence.changed_by_admin`), correction decided
(`correction.decided`), time entries changed, removed or backfilled by an
administrator (`entry.changed_by_admin`, one item per person and action),
leave account booked (`leave.booked`, in-app only by default), the leave notice
(`leave.notice`, **mandatory**: always in the app and by mail, the employer must
be able to show it was delivered) and the reminders `reminder.open_entry` and
`reminder.minijob`. Nobody is told about their own action (an administrator who
decides their own request gets nothing). Inactive and anonymised accounts get
nothing.

**Activity kinds** (administrators only): every audit action key (labels from the
audit log, so they stay in one place), `punch` for clock events, and the admin
reminders `reminder.request_overdue`, `reminder.remote_punch_review` and
`reminder.minijob.admin`. They go to active administrators with a second factor,
never to the one who caused the action. By default administrators get in-app item
and immediate mail for new vacation and absence requests, correction requests,
withdrawals and sick-leave records; everything else is off. `punch`, `sso.login`
and other kinds that show individual behaviour carry a hint on the preferences
page: using them to monitor staff may need the works council's agreement
(§ 87 Abs. 1 Nr. 6 BetrVG).

**Preferences** (`/konto/benachrichtigungen`). Per kind: in the app on or off, and
mail off, immediately or in the daily digest. The page has two parts, each saved
on its own. „Meine Meldungen“ holds what concerns the person themselves (their
requests, changes the administration made for them, their own reminders) and is
the only part employees see. „Meldungen für die Verwaltung“ is shown to
administrators only (with a second factor set up): requests of others, the admin
reminders and every audited action, grouped by category with „Alle an“ and „Alle
aus“. Mandatory kinds are shown locked. The server enforces the same rules
whatever is submitted: unknown kinds, the admin part for employees and mandatory
kinds are ignored, and saving one part never touches the other. Mail choices are hidden while mail is off; the digest
option is hidden (and a stored digest choice is treated as immediate) while the
scheduled job is not set up. A kind with the inbox off and mail on keeps a hidden
row so the mail can be sent, retried and digested.

**Mail content.** Mails of sick-related kinds (`absence.sick.record`,
`absence.admin.sick`, `absence.sicknote.confirm`, `absence.creditback`) and about
absences of type SICK or CHILD_SICK say only „Neue Meldung in der Zeiterfassung“
with a link, in single mails and in the digest alike. All links use `AUTH_URL`.

**Scheduled job** (`POST /api/cron/notifications`, see README). It answers 404
unless `CRON_SECRET` is set (at least 32 characters), checks
`Authorization: Bearer …` in constant time, accepts only POST, is never cached and
is the only route outside the session check besides the calendar feed and the
read API. Each run: creates due reminders (work entry open longer than the
threshold, default 10 h; Minijob entries whose end is missing,
MiLoG § 17; requests pending longer than N working days, default 3; unreviewed
remote clock-outs), once per kind, target and day; retries mails that failed;
sends the daily digest once the configured Berlin hour has been reached (default
07:00), once per day; and prunes read items. It is safe to run twice at once.
The thresholds, the digest hour and the time of the last run are under
*Einstellungen, Benachrichtigungen*.

**Retention.** Read items are deleted after 180 days. All items created before the
retention cutoff go with the retention purge (Verwaltung, Aufbewahrung).
Anonymising a person deletes their items and preferences and removes them as the
originator of other people's items. The Art. 15 export lists a person's items and
preferences.

**Audit log.** `settings.notificationPolicy`.

## Leave account

The leave account is kept per year.

- The contract entitlement is entered on a 5-day basis and scaled to the days
  actually worked, per period when the schedule changes.
- BUrlG §3 / §4 / §5, SGB IX §208 and JArbSchG §19 apply.
- Leave spanning New Year is charged to each year separately.
- Everything else is a per-year booking with a reason: carry-over, extra days,
  reduction, payout, forfeiture, correction. Bookings are reversed by
  counter-booking, never edited.
- Requests beyond the balance are warned about, not blocked.

**Planning next year.** Leave can be requested up to 31 December of next
year. *Urlaub & Abwesenheit* has a year switch (last, this and next year), and
the pending list shows the remaining leave per year a request touches. While
this year is not closed, next year's account shows a projected carry-over: this
year's available days (remaining minus pending), never below 0. It is only a
display and warning figure. It is never booked and never used by the
Jahresabschluss or the leave notice.

**Jahresabschluss.** Closing a year freezes it and books the carry-over
(*Abwesenheiten → Jahresabschluss*).

**Leave notice.** The statutory notice about remaining leave is generated as a
letter (PDF) and recorded per year, because leave only lapses after such a
notice.

## Public holidays

Public holidays are computed automatically per Bundesland and year, with
movable feasts derived from Easter. There is nothing to import. Gifted or
company days (full or half) can be added on top. Adding or removing a day
recounts approved leave.

## Month closing (Monatsabschluss)

Once a person's month has gone to payroll, an admin closes it. From then on
nothing that changes that month's figures is accepted (time corrections,
back-fills, absences) for anyone, admins included, until the month is re-opened
with a reason. Closing and re-opening are both audited. Only a month that has
ended can be closed.

## Administration and statistics

- User and schedule management.
- A view of all timesheets, with batch entry.
- Statistics with monthly figures and weekly trends per person: Ist, cumulative
  Saldo, Ist vs. Soll and absence days, for up to eight people and a year per
  page.
- Settings with terminals, holidays, audit log and retention as tabs.

## Exports

- Payroll-ready CSV and PDF per employee and month.
- Raw-entries CSV.
- Leave notice letter (PDF).

## Data protection (DSGVO)

- Per-person data export (Art. 15) and anonymisation (Art. 17).
- A configurable retention period, 4 years by default.
- No biometric data, no location tracking. See
  [Security](../README.md#security) in the README for what a punch records.
