/**
 * PIN authentication for the admin panel.
 *
 * The panel is a single-user control plane, so a four-digit PIN configured as
 * the `ADMIN_PIN` Worker secret is enough for the first version. Successful
 * logins receive a signed, HttpOnly session cookie. Uploads, deletes, and
 * profile reads/writes require that cookie; the device-facing sync endpoints
 * stay public because Kite does not authenticate to the API yet.
 */

export const SESSION_COOKIE = 'kite_admin_session';
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 30 * 1000;
const LOCAL_DEFAULT_PIN = '1234';

interface RateLimitEntry {
  count: number;
  blockedUntil: number;
  updatedAt: number;
}

const rateLimits = new Map<string, RateLimitEntry>();
const RATE_LIMIT_PRUNE_THRESHOLD = 256;

function isLoopback(hostname: string): boolean {
  const host = hostname.toLowerCase();

  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]'
  );
}

function configuredPin(env: Env, request: Request): string | null {
  const configured = env.ADMIN_PIN?.trim();

  if (configured && /^\d{4}$/.test(configured)) {
    return configured;
  }

  // Keep local development usable without a secrets file. A deployed Worker
  // must set ADMIN_PIN or every login is rejected.
  if (isLoopback(new URL(request.url).hostname)) {
    return LOCAL_DEFAULT_PIN;
  }

  return null;
}

export function isAuthConfigured(env: Env, request: Request): boolean {
  return configuredPin(env, request) !== null;
}

function sessionSecret(env: Env, request: Request): string | null {
  const secret = env.SESSION_SECRET?.trim();

  if (secret && secret.length >= 16) {
    return secret;
  }

  return configuredPin(env, request);
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '');
}

function decodeBase64Url(value: string): Uint8Array | null {
  try {
    const padded = value.replace(/-/gu, '+').replace(/_/gu, '/');
    const binary = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='));
    const bytes = new Uint8Array(binary.length);

    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }

    return bytes;
  } catch {
    return null;
  }
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }

  let difference = 0;

  for (let index = 0; index < a.length; index += 1) {
    difference |= a[index] ^ b[index];
  }

  return difference === 0;
}

async function sign(secret: string, payload: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  return new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)),
  );
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');

  if (!header) {
    return null;
  }

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');

    if (separator === -1) {
      continue;
    }

    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }

  return null;
}

function cookieAttributes(request: Request, maxAge: number): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';

  return `Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

async function createSessionToken(
  secret: string,
  expiresAt: number,
): Promise<string> {
  const payload = `v1:${expiresAt}`;
  const signature = await sign(secret, payload);

  return `${payload}.${encodeBase64Url(signature)}`;
}

async function verifySessionToken(
  secret: string,
  token: string,
): Promise<boolean> {
  const separator = token.lastIndexOf('.');

  if (separator <= 0) {
    return false;
  }

  const payload = token.slice(0, separator);
  const signature = decodeBase64Url(token.slice(separator + 1));

  if (!signature) {
    return false;
  }

  const match = /^v1:(\d+)$/u.exec(payload);

  if (!match) {
    return false;
  }

  const expiresAt = Number(match[1]);

  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now() / 1000) {
    return false;
  }

  const expected = await sign(secret, payload);

  return constantTimeEqual(signature, expected);
}

export async function isAuthenticated(
  request: Request,
  env: Env,
): Promise<boolean> {
  const secret = sessionSecret(env, request);

  if (!secret) {
    return false;
  }

  const token = readCookie(request, SESSION_COOKIE);

  if (!token) {
    return false;
  }

  return verifySessionToken(secret, token);
}

function clientKey(request: Request): string {
  return (
    request.headers.get('cf-connecting-ip') ??
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'unknown'
  );
}

export function isRateLimited(request: Request): boolean {
  const entry = rateLimits.get(clientKey(request));

  return entry !== undefined && Date.now() < entry.blockedUntil;
}

function pruneRateLimits(now: number): void {
  if (rateLimits.size < RATE_LIMIT_PRUNE_THRESHOLD) {
    return;
  }

  for (const [key, entry] of rateLimits) {
    // Keep entries that are still locked out, and drop stale keys so a
    // distributed attack cannot grow the map without bound.
    if (now >= entry.blockedUntil && now - entry.updatedAt > LOCKOUT_MS) {
      rateLimits.delete(key);
    }
  }
}

function recordFailure(request: Request): void {
  const key = clientKey(request);
  const now = Date.now();

  pruneRateLimits(now);

  const entry = rateLimits.get(key) ?? {
    count: 0,
    blockedUntil: 0,
    updatedAt: now,
  };
  const next = { ...entry, count: entry.count + 1, updatedAt: now };

  if (next.count >= MAX_ATTEMPTS) {
    next.count = 0;
    next.blockedUntil = now + LOCKOUT_MS;
  }

  rateLimits.set(key, next);
}

export function clearRateLimit(request: Request): void {
  rateLimits.delete(clientKey(request));
}

export function checkPin(
  request: Request,
  env: Env,
  pin: unknown,
): { ok: true } | { ok: false; reason: 'invalid' | 'unconfigured' } {
  const expected = configuredPin(env, request);

  if (!expected) {
    return { ok: false, reason: 'unconfigured' };
  }

  if (typeof pin !== 'string' || !/^\d{4}$/u.test(pin)) {
    recordFailure(request);
    return { ok: false, reason: 'invalid' };
  }

  const candidate = new TextEncoder().encode(pin);
  const target = new TextEncoder().encode(expected);

  if (!constantTimeEqual(candidate, target)) {
    recordFailure(request);
    return { ok: false, reason: 'invalid' };
  }

  clearRateLimit(request);
  return { ok: true };
}

export async function sessionCookie(
  request: Request,
  env: Env,
): Promise<string | null> {
  const secret = sessionSecret(env, request);

  if (!secret) {
    return null;
  }

  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const token = await createSessionToken(secret, expiresAt);

  return `${SESSION_COOKIE}=${token}; ${cookieAttributes(request, SESSION_TTL_SECONDS)}`;
}

export function clearedSessionCookie(request: Request): string {
  return `${SESSION_COOKIE}=; ${cookieAttributes(request, 0)}`;
}

/**
 * Protect state-changing requests from cross-site form submissions. Cookies
 * are already SameSite=Strict, but an explicit origin check is cheap.
 */
export function hasTrustedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');

  if (!origin) {
    return true;
  }

  return origin === new URL(request.url).origin;
}
