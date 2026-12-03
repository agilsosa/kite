# Kite Admin

Cloudflare Workers + Vite control plane for Kite. It stores one child profile
and a shared file folder, publishes the profile through the remote configuration
contract documented in
[`../kite/docs/REMOTE-CONFIG.md`](../kite/docs/REMOTE-CONFIG.md), and lets Kite
devices mirror uploaded files into `Documents/Kite`.

The panel is protected by a four-digit admin PIN. Set it as the `ADMIN_PIN`
Worker secret before exposing the panel publicly; local development on
`localhost` falls back to `1234`.

## Stack

- Vite 8 with the Cloudflare Vite plugin
- React 19 for the admin interface
- Tailwind CSS v4 with the launcher's paper-and-ink theme
- Cloudflare Workers for the API, with static assets served by Workers Assets
- Workers KV for the single published profile
- R2 for the shared files

## Structure

```text
apps/admin
├── shared/profile.ts         Profile types, limits, and validation
├── shared/files.ts           Shared file manifest and path rules
├── src/                      React admin interface
│   ├── components/           Kite-styled editor sections and PIN gate
│   ├── api.ts                Fetch helpers
│   └── editor.ts             Editor state and payload preview
├── worker/index.ts           Worker API entry point
├── worker/auth.ts            PIN verification and signed sessions
├── worker/files.ts           R2 manifest, upload, download, and delete
├── worker-configuration.d.ts Generated Worker types
├── vite.config.ts
└── wrangler.jsonc
```

## Commands

Run from this directory, or use the root aliases.

```bash
npm run dev         # Vite dev server with the Worker in workerd
npm run build       # Type-check and build to dist/
npm run preview     # Build and preview through the Workers runtime
npm run deploy      # Build and deploy with Wrangler
npm run cf-typegen  # Regenerate worker-configuration.d.ts
```

From the repository root:

```bash
npm run dev --workspace=kite-admin
npm run build --workspace=kite-admin
npm run deploy --workspace=kite-admin
```

## API

| Method   | Path                | Auth   | Purpose                                                             |
| -------- | ------------------- | ------ | ------------------------------------------------------------------- |
| `GET`    | `/api/health`       | Public | Service status plus whether a profile has been published.           |
| `GET`    | `/api/auth/session` | Public | Reports whether the request has a valid admin session.              |
| `POST`   | `/api/auth/login`   | Public | Checks the four-digit PIN and sets the session cookie.              |
| `POST`   | `/api/auth/logout`  | Public | Clears the session cookie.                                          |
| `GET`    | `/api/profile`      | Admin  | Returns the stored profile for the admin editor.                    |
| `PUT`    | `/api/profile`      | Admin  | Validates, stores, and republishes the profile with a new revision. |
| `GET`    | `/api/sync`         | Public | Returns the profile in the exact shape Kite expects.                |
| `GET`    | `/api/files`        | Public | Lists the published files for Kite.                                 |
| `GET`    | `/api/files/<path>` | Public | Downloads one published file.                                       |
| `PUT`    | `/api/files/<path>` | Admin  | Uploads a file, or replaces it when the path already exists.        |
| `DELETE` | `/api/files/<path>` | Admin  | Deletes a published file.                                           |

`GET /api/sync` returns `404` until the first profile is saved. It always sends
a complete profile: `schemaVersion`, `revision`, `childName`, `volumeCap`,
`allowedOrigins`, `blockedDomains`, `allowedApps`, and `features` when present.
`parentPin` is intentionally omitted: the admin panel does not manage the adult
PIN on each device.

Every app must provide `paths.linux` and `paths.windows`; `paths.macos` is
optional. The Worker enforces the same limits as Kite: 40-character child name,
volume `0`–`100`, 50 websites, 300 blocked domains, 30 apps, 10 arguments per
app, and 64 KiB of features JSON.

### Blocked domains

The **Dominios bloqueados en el sistema** section publishes `blockedDomains`,
an exact-hostname list that Kite writes into the device hosts file. Entries are
exact, not wildcards: `roblox.com` does not block `www.roblox.com`, so add every
subdomain that must be blocked. The **Añadir lista recomendada** button fills in
common Roblox, YouTube, social-network, browser-game, and Minecraft hostnames.

The panel only publishes the list. Kite stages it after a sync, and a parent
must open **Ajustes de adultos → Equipo** and press **Aplicar bloqueo del
sistema** to approve the privileged write with polkit, UAC, or the macOS
administrator prompt. **Quitar bloqueo** removes only Kite's marked entries.

Validation normalizes case, strips a leading `*.`, sorts and deduplicates the
list, and rejects URLs, ports, paths, IP addresses, and single-label names. The
list is limited to 300 entries of at most 253 characters each.

The file manifest and downloads are public so Kite can synchronize without
credentials. Uploads and deletes require the admin session. Files are limited to
25 MiB each, 2,000 entries per manifest, 12 folder levels, and paths without
dotfiles, `..`, backslashes, or control characters.

## Local development

```bash
npm run dev --workspace=kite-admin
```

The KV and R2 bindings work in the local `workerd` instance even with the
placeholder namespace id checked into `wrangler.jsonc`. On `localhost` the admin
PIN defaults to `1234`. To use a different PIN, create an ignored `.dev.vars`
file:

```ini
ADMIN_PIN="4821"
SESSION_SECRET="a-long-random-string-for-development"
```

## Deployment

Run the Wrangler commands below from `apps/admin`; deploy from the repository
root. The [root README](../../README.md#deploy) has the full project runbook,
including Kite releases and device setup.

1. Log in to Cloudflare and confirm the account:

   ```bash
   npx wrangler login
   npx wrangler whoami
   ```

   In CI, set `CLOUDFLARE_API_TOKEN` instead of logging in interactively.

2. Create the production KV namespace:

   ```bash
   npx wrangler kv namespace create PROFILE
   ```

3. Replace the placeholder `id` in `wrangler.jsonc` with the printed id:

   ```jsonc
   "kv_namespaces": [
     {
       "binding": "PROFILE",
       "id": "<printed-id>",
     },
   ],
   ```

4. Create the R2 bucket that stores shared files (R2 must be enabled on the
   account):

   ```bash
   npx wrangler r2 bucket create kite-files
   ```

   If you use a different bucket name, update `r2_buckets[0].bucket_name` in
   `wrangler.jsonc`.

5. Set the admin PIN and a session secret:

   ```bash
   npx wrangler secret put ADMIN_PIN   # exactly four digits
   openssl rand -base64 32             # copy the output
   npx wrangler secret put SESSION_SECRET
   ```

   `SESSION_SECRET` is optional; when omitted, sessions are signed with the PIN
   itself. Use a long random value in production.

6. If you changed bindings or the compatibility date, regenerate the Worker
   types from the repository root and commit them:

   ```bash
   npm run cf-typegen --workspace=kite-admin
   ```

7. Deploy from the repository root:

   ```bash
   npm run deploy --workspace=kite-admin
   ```

   This builds the Worker and assets before calling Wrangler. Do not run a bare
   `npx wrangler deploy`; the build writes the generated config that points
   Wrangler at `dist/`. `npm run admin:deploy` is an alias for the same command.

8. Verify the deployment:

   ```bash
   curl -s https://kite-admin.<your-subdomain>.workers.dev/api/health
   # {"ok":true,"service":"kite-admin","hasProfile":false,"authRequired":true}

   curl -s https://kite-admin.<your-subdomain>.workers.dev/api/auth/session
   # {"authenticated":false,"configured":true,"expiresIn":43200}
   ```

   Open the printed URL, enter the PIN, publish a profile, and confirm that
   `/api/health` reports `hasProfile: true` and `/api/sync` returns JSON.

9. **Custom domain (optional):** in the Cloudflare dashboard, open
   **Workers & Pages → kite-admin → Settings → Domains & Routes → Add custom
   domain**. Kite accepts only HTTPS sync endpoints, so do not serve the panel
   over plain HTTP.

10. **Redeploying:** run `npm run deploy --workspace=kite-admin` again. KV, R2,
    and secrets persist; only code and assets change. To rotate credentials, run
    `npx wrangler secret put ADMIN_PIN` or `SESSION_SECRET` again from
    `apps/admin`.

Deployment requires a Cloudflare account and `wrangler login` (or a
`CLOUDFLARE_API_TOKEN` in CI).

## Security

- A four-digit PIN is convenient, not strong. Five failed attempts from one IP
  trigger a 30-second lockout per Worker isolate, but a distributed attacker can
  still guess. Use a hostname that is not easy to find and change the PIN from
  the default whenever the Worker is reachable from the internet.
- Session cookies are HttpOnly, SameSite=Strict, and signed with HMAC-SHA256.
  They expire after 12 hours. Changing `ADMIN_PIN` or `SESSION_SECRET`
  invalidates existing sessions.
- Write access to `/api/profile` is equivalent to knowing every device's parent
  PIN: it can add websites and native executables. Treat the admin session as
  the most sensitive credential in the system.
- The file manifest and file contents are public. Do not upload personal or
  private material until the sync API supports device authentication.
