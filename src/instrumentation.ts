// Runs once when the server starts. A malformed SETTINGS_ENCRYPTION_KEY stops
// the server here, with a clear message, like a half-configured SSO provider
// does (src/lib/sso-config.ts), instead of failing on the first mail.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { deriveSecretKey } = await import("@/lib/secret-box");
  deriveSecretKey(process.env);
}
