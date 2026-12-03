/**
 * Secrets are set with `wrangler secret put` and are therefore not part of the
 * generated binding types. R2/KV bindings are generated from wrangler.jsonc.
 */
interface Env {
  /** Four-digit PIN required to open the admin panel. */
  ADMIN_PIN?: string;
  /** Optional HMAC key for admin session cookies. Defaults to ADMIN_PIN. */
  SESSION_SECRET?: string;
}
