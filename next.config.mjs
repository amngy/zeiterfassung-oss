/** @type {import('next').NextConfig} */
const isProd = process.env.NODE_ENV === "production";

// Content-Security-Policy. Self-hosted only, no external CDNs/fonts/analytics
// (a DSGVO requirement), so everything is 'self'. Next injects small inline
// bootstrap scripts and inline styles, hence 'unsafe-inline'; dev/HMR also needs
// 'unsafe-eval' and a websocket connection. A stricter nonce-based policy can be
// layered on later (see README › Security).
// Single sign-on (#25): the sign-in buttons are forms, and the browser follows
// the server's redirect to the identity provider. CSP `form-action` applies to
// that redirect chain, so each enabled provider's origin must be listed here.
// Read from the environment at BUILD time: rebuild after changing AUTH_* SSO
// variables. This mirrors the providers registered in src/lib/sso.ts.
// A broken issuer is reported with a clear message by src/lib/sso-config.ts at
// start-up; here it must not fail the build with a bare "Invalid URL".
function oidcOrigin(issuer) {
  try {
    return new URL(issuer ?? "").origin;
  } catch {
    return null;
  }
}

const ssoFormActions = [
  process.env.AUTH_MICROSOFT_ENTRA_ID_ID ? "https://login.microsoftonline.com" : null,
  process.env.AUTH_GOOGLE_ID ? "https://accounts.google.com" : null,
  process.env.AUTH_OIDC_ID ? oidcOrigin(process.env.AUTH_OIDC_ISSUER) : null,
].filter(Boolean);

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self'${isProd ? "" : " ws:"}`,
  "object-src 'none'",
  "base-uri 'self'",
  ["form-action 'self'", ...ssoFormActions].join(" "),
  "frame-ancestors 'none'",
  ...(isProd ? ["upgrade-insecure-requests"] : []),
].join("; ");

const nextConfig = {
  reactStrictMode: true,
  // Argon2 (native binding) must not be bundled into server components output tracing.
  serverExternalPackages: ["@node-rs/argon2"],
  // Static security-header baseline applied to every response.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          // Harmless over HTTP; enforces HTTPS once served over TLS (Railway).
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-DNS-Prefetch-Control", value: "off" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()",
          },
        ],
      },
      // Last, so it overrides the baseline: the calendar feed carries its
      // secret in the path and must send no Referer at all.
      {
        source: "/api/kalender/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
      // Same for the password link, which carries its single-use token in the path.
      {
        source: "/passwort-setzen/:path*",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default nextConfig;
