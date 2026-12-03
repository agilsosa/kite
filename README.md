# Kite

Kite is a monorepo for a kiosk-locked desktop launcher and the admin service
that manages its child profiles.

## Projects

| Workspace    | Package      | Description                                                                               |
| ------------ | ------------ | ----------------------------------------------------------------------------------------- |
| `apps/kite`  | `kite`       | Electron launcher for the child device. See [`apps/kite/README.md`](apps/kite/README.md). |
| `apps/admin` | `kite-admin` | Cloudflare Workers + Vite panel that publishes the profile consumed by remote sync.       |

Shared code can live under `packages/*` when both apps need it.

## Requirements

- Node.js 22 or newer
- npm 10 or newer (the repository pins npm 12.2.1 via `packageManager`)

## Setup

```bash
npm install
```

## Development

Run every app's development task in parallel:

```bash
npm run dev
```

Or start one workspace:

```bash
npm run dev --workspace=kite
npm run dev --workspace=kite-admin
```

The two dev servers use fixed ports so they can run at the same time: the admin
panel is on `http://localhost:5173` and Kite's renderer dev server is on
`http://localhost:5174`. If either port is taken, the command fails instead of
quietly moving to another port and serving the wrong app.

## Checks

```bash
npm run typecheck
npm run lint
```

## Build

```bash
npm run build
```

`apps/kite` packages the Electron app with Electron Forge. `apps/admin` builds
the Worker bundle and static assets into `dist/`.

## Deploy

There are two independent deployments:

1. **Admin control plane** — a Cloudflare Worker that stores the child profile
   and the shared files. Deploy it first so devices have a sync URL.
2. **Kite kiosk app** — GitHub Releases with the Windows installer, Linux
   packages, and the update feed. Install a release on each device.

All commands below run from the repository root unless a step says otherwise.

### 1. Deploy the admin service

#### One-time Cloudflare setup

You need a Cloudflare account with R2 enabled. Install dependencies first so
`npx wrangler` uses the pinned version, then log in:

```bash
npm ci

npx wrangler login
npx wrangler whoami

cd apps/admin
npx wrangler kv namespace create PROFILE
npx wrangler r2 bucket create kite-files
```

Copy the `id` printed by the KV command into `apps/admin/wrangler.jsonc`,
replacing the placeholder:

```jsonc
"kv_namespaces": [
  {
    "binding": "PROFILE",
    "id": "<printed-id>",
  },
],
```

Keep `r2_buckets[0].bucket_name` as `kite-files` unless you created a different
bucket, in which case update both places. Then set the admin PIN and a session
secret (still inside `apps/admin`):

```bash
npx wrangler secret put ADMIN_PIN   # must be exactly four digits
openssl rand -base64 32             # copy the output for the next command
npx wrangler secret put SESSION_SECRET
```

`SESSION_SECRET` is optional; without it, session cookies are signed with the
PIN. Use a long random value in production, or any password-manager-generated
string if `openssl` is unavailable.

#### Deploy and verify

Return to the repository root, then run:

```bash
npm run typecheck
npm run lint
npm run deploy --workspace=kite-admin
```

`npm run deploy` builds the Worker and static assets first, then calls Wrangler.
Do not run a bare `npx wrangler deploy`: the build also writes the generated
config that points Wrangler at `dist/`.

If you changed bindings or the compatibility date in `wrangler.jsonc`,
regenerate and commit the Worker types before deploying:

```bash
npm run cf-typegen --workspace=kite-admin
```

Wrangler prints the deployment URL, normally
`https://kite-admin.<your-subdomain>.workers.dev`. If it reports that the
account has no `workers.dev` subdomain, register one in **Workers & Pages →
Settings → Subdomain**, or use a custom domain instead. To use a custom domain,
open the Cloudflare dashboard and go to **Workers & Pages → kite-admin →
Settings → Domains & Routes → Add custom domain**. Kite accepts only HTTPS sync
endpoints (HTTP is allowed only for `localhost` during development).

Check the deployment:

```bash
curl -s https://kite-admin.<your-subdomain>.workers.dev/api/health
# {"ok":true,"service":"kite-admin","hasProfile":false,"authRequired":true}

curl -s https://kite-admin.<your-subdomain>.workers.dev/api/auth/session
# {"authenticated":false,"configured":true,"expiresIn":43200}
```

Then open the panel in a browser:

1. Enter the `ADMIN_PIN`.
2. Fill in the child profile. Every app needs both a Linux and a Windows path.
3. Press **Guardar y publicar**.
4. Optionally upload shared files in **Archivos compartidos**.
5. Run `/api/health` again: `hasProfile` should now be `true`, and `/api/sync`
   should return the profile JSON.

`/api/sync` and `/api/files` are public so Kite can read them. The panel,
`PUT /api/profile`, and file uploads/deletes require the admin session.

### 2. Publish a Kite release

#### One-time GitHub setup

1. Put the repository on GitHub as a **public** repository.
   `update.electronjs.org` only reads public releases. The owner and name live
   in `apps/kite/src/shared/release.ts` and `apps/kite/package.json`; change them
   if your repository is not `agilsosa/kite`.
2. Open **Settings → Actions → General → Workflow permissions** and select
   **Read and write permissions**. The release workflow needs `contents: write`.
3. Push `main`.

#### Release with GitHub Actions

```bash
git switch main
git pull --ff-only

npm ci
npm run typecheck
npm run lint

# Use patch, minor, or major as appropriate.
npm version patch --no-git-tag-version --workspace=kite

VERSION=$(node -p "require('./apps/kite/package.json').version")
git add apps/kite/package.json package-lock.json
git commit -m "Release $VERSION"
git tag "v$VERSION"
git push origin main "v$VERSION"
```

The tag must be `v` plus the exact `apps/kite/package.json` version; the
[release workflow](.github/workflows/release.yml) fails otherwise. Pushing the
tag runs two jobs:

- `windows` runs typecheck, lint, and `npm run release` to build the Squirrel
  installer, create a public GitHub Release, and upload `RELEASES`, the
  `.nupkg`, and the `Setup.exe`.
- `linux` builds the `.deb` and `.rpm`, attaches them to the same release, and
  uploads `SHA256SUMS`.

Confirm the release contains those assets. Windows devices update through
`update.electronjs.org`; Linux devices use the packaged `pkexec` helper. Both
wait for a parent to approve the install. See
[Publishing updates](apps/kite/docs/UPDATES.md) for version rules, the update
flow, and troubleshooting.

#### Manual release fallback

Build on the target operating system; Electron Forge does not cross-compile
reliably. Use this only when Actions is unavailable.

Windows (PowerShell):

```powershell
$env:GITHUB_TOKEN = "<token with Contents: read and write>"
npm ci
npm run typecheck
npm run lint
npm run release --workspace=kite
```

Linux:

```bash
export GITHUB_TOKEN="<token with Contents: read and write>"
npm ci
npm run typecheck
npm run lint
npm run release:linux --workspace=kite

VERSION=$(node -p "require('./apps/kite/package.json').version")
cd apps/kite/out/make
{ (cd deb/x64 && sha256sum *.deb); (cd rpm/x64 && sha256sum *.rpm); } > SHA256SUMS
gh release upload "v$VERSION" SHA256SUMS --clobber
```

The Linux updater refuses a release that has no `SHA256SUMS`.

### 3. Prepare each device

1. Install the latest release:
   - **Windows:** run `kite-<version> Setup.exe`.
   - **Debian/Ubuntu:** `sudo apt install ./kite_<version>_amd64.deb`
   - **Fedora/RHEL:** `sudo dnf install ./kite-<version>-1.x86_64.rpm`
   - **macOS:** build, sign, and notarize locally; the GitHub workflow publishes
     Windows and Linux assets only.
2. Start Kite and open **Ajustes de adultos**. On first use Kite asks you to
   create a 4–8 digit parent PIN. This is separate from the admin panel's PIN.
3. Open **Sincronización**, paste `https://<your-admin-host>/api/sync`, and press
   **Actualizar desde el servidor**. The profile, apps, websites, and shared
   files are applied. The blocked-domain list is staged.
4. Open **Equipo**, review the staged domain list, and press **Aplicar bloqueo
   del sistema**. Approve the administrator password prompt (polkit, UAC, or
   macOS). Hosts entries are exact, so every subdomain that must be blocked has
   to be in the published list.
5. Shared files are mirrored to `Documents/Kite`. Kite checks 30 seconds after
   startup and every 10 minutes; the parent can also press **Sincronizar
   archivos**.
6. Apply the OS kiosk configuration and system dependencies from
   [Deployment and OS lockdown](apps/kite/docs/DEPLOYMENT.md):
   - Linux: NetworkManager (`nmcli`), `alsa-utils`, `wmctrl` on X11, `wlrctl`
     on wlroots compositors, plus `curl` and `polkit` for updates and the
     domain-block prompt.
   - Windows/macOS: kiosk policy, auto-launch approval, UAC/administrator access
     for the domain block, and the Documents privacy permission on macOS.

The profile changes only when a parent presses **Actualizar desde el servidor**.
Shared files refresh automatically.

### Updating a deployment

- **Panel content:** edit and press **Guardar y publicar**. Redeploy code changes
  with `npm run deploy --workspace=kite-admin`; KV, R2, and secrets persist.
- **New Kite version:** repeat the release steps. Installed devices find the
  update and install it after parent approval. The first build that included the
  updater has to be installed manually.
- **New admin PIN or session secret:** run `npx wrangler secret put` again from
  `apps/admin`. Changing either invalidates existing admin sessions.

## Kiosk app

The Electron app is documented in [`apps/kite/README.md`](apps/kite/README.md),
including packaging, releases, the remote configuration contract, and the
acceptance checklist.

## Admin control plane

The Cloudflare app is documented in
[`apps/admin/README.md`](apps/admin/README.md).

Turborepo caches task results locally. Use `npx turbo run <task>` to target a
pipeline, or npm's `--workspace` flag to target a single package.

## Agent skills

Agent skills are stored in `.agents/skills/` and tracked by
`skills-lock.json`. The Turborepo skill was installed with:

```bash
npx skills add vercel/turborepo
```

It points agents at the documentation bundled with the installed `turbo`
package, so guidance always matches the pinned version.
