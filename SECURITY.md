# Security policy

This application stores personal data about employees (working times, absences,
sick days). Please report vulnerabilities privately so that operators can update
before details are public.

## Reporting a vulnerability

Use GitHub's **private vulnerability reporting**: open the repository's
*Security* tab and choose **Report a vulnerability**. Please do not open a public
issue, pull request or discussion for a security problem.

Helpful details: affected version or commit, steps to reproduce, and the impact
you expect. You will get an acknowledgement within a week.

## Supported versions

Only the latest commit on `main` receives fixes. Operators should update
regularly; migrations run automatically on deploy (`prisma migrate deploy`).

## Operator checklist

- Set a long random `AUTH_SECRET` and an explicit `SEED_ADMIN_PASSWORD`; change
  the admin password after the first login.
- Run behind a reverse proxy that terminates TLS and **sets** the client-IP
  header named in `CLIENT_IP_HEADER` (default `x-real-ip`). The login throttle
  depends on it; never expose the app port directly.
- Back up the database (`pg_dump`) and test restores, see the README.
- If single sign-on is enabled, require multi-factor authentication at the
  identity provider (Entra: Conditional Access; Google: 2-Step Verification
  enforced). The app does not ask for its own TOTP code on SSO sign-in.
- Entra ID: use the tenant's GUID in `AUTH_MICROSOFT_ENTRA_ID_ISSUER`, never
  `common`, and set the enterprise application to "Assignment required".
- Keep `AUTH_SECRET` stable: it also signs the short-lived link cookie for
  "Verknüpfen" under "Mein Konto".
- Keep the password login for administrators as a break-glass path; see
  "Passwort-Login nur für Administration" in the README.
