# Security model

Kite is designed for a shared device where the child should not be able to
leave the app, reach arbitrary files or websites, or change parent settings.
It is a launcher and UI lockdown, not a replacement for operating-system kiosk
configuration.

## Trust boundaries

| Boundary          | Trusted?  | Notes                                                    |
| ----------------- | --------- | -------------------------------------------------------- |
| Main process      | Yes       | Owns config, secrets, app paths, windows, and OS calls   |
| Preload bridge    | Yes       | Exposes a small typed API; no raw `ipcRenderer`          |
| Kite renderer     | Limited   | Sandboxed, no Node, no direct filesystem or shell access |
| Child web content | Untrusted | Separate session, sandboxed, no preload, no Node         |
| Native child apps | Varies    | Outside Kite's process boundary and outside its control  |
| Operating system  | Varies    | Must enforce kiosk/single-app mode for real lockdown     |

The child home screen receives only app IDs, names, and icons. Executable paths
are fetched only after the parent session is unlocked, for editing. The
renderer cannot launch anything that is not in the main-process allow-list, and
launch requests contain only an app ID.

## Controls in this codebase

### Renderer isolation

Every BrowserWindow sets:

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- `webSecurity: true`
- `allowRunningInsecureContent: false`
- `spellcheck: false`
- `devTools: false` when packaged

The main renderer gets a production Content Security Policy with no inline
scripts. The development server uses a relaxed policy for React Refresh and
HMR only.

The asar package enables Electron fuses that disable `ELECTRON_RUN_AS_NODE`,
Node CLI inspect arguments, and `NODE_OPTIONS`, plus asar integrity validation
and `OnlyLoadAppFromAsar`.

### IPC

`src/shared/ipc.ts` is the complete channel list. The preload bridge in
`src/preload/index.ts` maps those channels to `window.api`; the renderer never
receives `ipcRenderer`.

`src/main/ipcHandlers.ts` validates every payload in the main process:

- Every request must come from the main window's top frame. Subframes and other
  windows are rejected. The taskbar shares this window, so it uses the same
  guard.
- App launches accept only a string ID. The path is resolved from config and
  must exist.
- Taskbar activations accept only `app:<id>` or `web:<window id>` strings, and
  the referenced app or window must still exist.
- Power actions accept only `restart` or `shutdown`, and only after the
  renderer has shown its confirmation dialog.
- URLs must be strings under 2048 characters and are checked against the
  HTTPS origin allow-list.
- Volume must be a number, mute must be a boolean, and Wi-Fi credentials must be
  strings.
- Config updates are normalized and length-limited in `src/main/config.ts`.
- Parent-only actions require an unlocked parent session.
- Wi-Fi scan, connect, and disconnect are intentionally available without the
  parent session, so the child can fix connectivity from the home screen. The
  same main-window and payload checks still apply.

### File explorer confinement

`src/main/files.ts` is the only module that touches the filesystem for the
explorer. The renderer never supplies a path:

- Requests contain a root ID (`documents` or `downloads`) and at most 24 path
  segments. Unknown roots, absolute paths, `..`, empty segments, path separators,
  NUL bytes, and segments starting with `.` are rejected.
- The root is resolved from the operating system's known folders. On Linux,
  Kite reads `user-dirs.dirs` directly (honoring `XDG_CONFIG_HOME`) so localized
  folders such as `~/Documentos` work even when the `xdg-user-dir` binary is
  missing, then falls back to `~/Documents` or `~/Downloads`. A candidate is
  used only if it exists as a directory, and the home directory itself is never
  used as a root.
- Both the root and the target are passed through `realpath`, and the target
  must remain inside the real root. Symlinks that resolve outside the root are
  rejected on read and omitted from listings.
- Dotfiles are hidden and unreachable. Listings are capped at 500 entries.
- Previews are read-only: raster images (PNG, JPEG, GIF, WebP, BMP, AVIF, ICO)
  up to 12 MB become data URLs; text files from an extension allow-list up to
  256 KB are read and truncated; other files return a message. SVG is excluded
  because it can reference external content.
- Filesystem errors are mapped to short messages, so raw paths and error codes
  do not reach the renderer.

The built-in Files app is a separate frameless `BrowserWindow` with the same
sandbox flags and preload bridge, loading the packaged renderer with a `#files`
hash. It is not a web partition and cannot navigate to a website. The main
process scopes its bridge:

- `files:roots`, `files:list`, and `files:read` accept the main window and the
  Files window.
- `files:open` is accepted only from the main window, so a Files window cannot
  spawn more windows.
- `files:close` is accepted only from the Files window.
- Every other IPC handler still requires the main window, so the Files window
  cannot change config, launch apps, or unlock parent settings.

The Files window is app-sized above Kite, appears in the taskbar, and closes
from its Home button, `Escape`, or the taskbar Kite home button.

### Parent authentication

- PINs are 4–8 digits and stored as a random-salt scrypt hash (64-byte output).
- Verification uses `timingSafeEqual`.
- Five failed attempts trigger a 30-second lockout.
- The unlock session lives in main-process memory and expires after five
  minutes. Opening settings refreshes the session; closing settings clears it.
- A successful remote-config sync replaces the PIN only when the response
  includes `parentPin`. Kite hashes it locally with a fresh salt; the plain PIN
  is never stored. Treat write access to the sync endpoint as equivalent to
  knowing the adult PIN.
- There is no PIN recovery path other than deleting the Kite config or
  configuring a sync endpoint that sends a new PIN.

### OS-level domain blocking

The remote profile can publish `blockedDomains`, an exact-hostname list that
Kite stages locally. It is never applied automatically:

- Only the main-window, parent-unlocked IPC handlers can request the status,
  apply, or clear operations.
- The renderer supplies no domain list and no command. The main process reads
  the staged, validated configuration and passes it to a fixed privileged
  helper.
- Linux ships `/usr/lib/kite/kite-block`, installed root-owned by the package
  post-install script. `pkexec` prompts for an administrator password through a
  polkit rule that deliberately returns `AUTH_ADMIN` instead of auto-approving.
- Windows ships `kite-block.ps1` outside `app.asar`. A standard-user process
  re-launches it through `Start-Process -Verb RunAs`, so the UAC prompt is the
  authorization boundary.
- macOS runs the bundled shell helper through `osascript` with administrator
  privileges.
- Every helper accepts only `apply`, `clear`, or `status`; validates each
  hostname against a strict DNS-label pattern; caps the list at 300 entries;
  writes only the marked block in the platform hosts file; preserves existing
  lines; and removes only its own markers. There is no caller-supplied hosts
  path, script, URL, or package.
- After writing, Kite re-reads the hosts file and compares it with the staged
  list. The UI reports the applied list, the staged list, the last apply time,
  and whether a change is pending.

Hosts entries are exact, not wildcards. `roblox.com` does not block
`www.roblox.com`. The admin panel ships a curated list and the docs require every
subdomain to be listed. A hosts block does not stop direct-IP connections, a VPN,
an alternate resolver, or an app that bypasses the system resolver.

### Navigation and new windows

`src/main/security.ts`:

- `will-navigate` and `will-redirect` parse the URL and compare the exact
  `origin` for child windows.
- The main renderer may navigate only within its packaged renderer directory
  (or the dev-server origin).
- `setWindowOpenHandler` always returns `deny`. If the target is an allowed
  origin, Kite opens its own isolated child window instead.
- Webviews are blocked.
- `file:`, `javascript:`, `data:`, and arbitrary `https:` navigations are not
  accepted outside the rules above.
- Child windows close on `Escape` or via the injected Home button, which is
  intercepted as a navigation to an internal sentinel URL.

### Website shortcuts outside Kite

`src/main/ipcHandlers.ts` validates an allowed origin, then
`src/main/externalBrowser.ts` opens it in the first installed browser:

- Chrome via `--app=<url>` (a chromeless app window), otherwise Firefox via
  `--new-window <url>`.
- Detection is Chrome first, then Firefox: `PATH` on Linux, standard install
  directories on Windows, and `/Applications` or `~/Applications` on macOS.
- If no browser is found, or it fails to spawn, Kite falls back to the sandboxed
  child window above.
- Once the external browser owns the page, Kite cannot enforce the allow-list,
  block downloads, or inject the Home button. The OS-level hosts block and the
  kiosk account remain the only guards; this is a deliberate trade-off.

### Permissions and devices

Both the default session and `persist:child-web`:

- Deny every permission request.
- Return `false` from permission checks.
- Deny HID, USB, and serial device permissions.
- Block downloads.

The child session also receives a CSP on every response. It allows HTTPS
content so real sites work, but blocks plugins (`object-src 'none'`) and
embedded frames (`frame-src 'none'`). Some sites that depend on iframes or
camera/microphone access will not work, by design.

### Kiosk lifecycle

- The app holds a single-instance lock; a second launch focuses the main window.
- The main window is frameless, not closable, not
  minimizable/maximizable/movable, skipped from the OS taskbar, and sized to
  the usable work area of the primary display. Its own taskbar is part of that
  window, below the home screen.
- The main window is constructed with `resizable: true` on purpose. On
  Wayland, `resizable: false` makes Chromium advertise a fixed size, and a
  compositor fullscreen then reports the output size plus the decoration
  shadow extents (for example `1398×778` on a `1366×768` screen), which pushes
  the right and bottom of the taskbar off-screen. There is no resize handle:
  the window is frameless, not movable, and the layout is re-applied when
  display metrics change or fullscreen ends.
- Kite is deliberately not always-on-top. Launched apps appear above it, and
  the child switches between them with the in-window taskbar. Closing an app
  reveals Kite again.
- The Files app is a separate sandboxed BrowserWindow. It is app-sized so the
  taskbar stays visible, is listed in the taskbar, and is destroyed by the
  taskbar Kite home button. Website shortcuts normally open in an installed
  Chrome (app window) or Firefox, outside Kite; a sandboxed child window is used
  only when neither browser is installed.
- Layout is re-applied when the display configuration changes.
- On Sway, Wayland ignores client-requested positions, so the main process asks
  `swaymsg` for the usable workspace and moves Kite's windows there. Launched
  native apps are floated and sized so they stay above Kite. These calls are
  best-effort and use only numeric window IDs read from Sway's own tree.
- Closing the main window is prevented unless a parent-authorized quit is in
  progress.
- `before-quit` is prevented during normal operation.
- Renderer crashes reload the main window.
- Global shortcuts are registered as no-ops for common escape accelerators.
- The application menu is removed.
- The window ignores menu shortcuts.

## Known limitations

- **OS shortcuts cannot all be blocked.** `Ctrl+Alt+Del`, the Windows key,
  `Cmd+Tab`, Mission Control, and similar combinations are handled by the OS.
  `globalShortcut` registration can also fail for reserved accelerators.
- **Native apps are outside the sandbox.** Once launched, an allowed app can
  behave however it wants. Choose apps carefully and use OS-level kiosk mode.
  A native app can also cover Kite's in-window taskbar, and on some compositors
  it may ignore the size Kite requests.
- **External websites are outside the sandbox.** Website shortcuts open in
  Chrome or Firefox when installed. The allowed-origin list only gates the
  initial URL; the browser can then navigate anywhere, and Kite cannot close it
  from its taskbar.
- **Window placement is compositor-specific.** Sway is supported explicitly.
  Other Wayland compositors may ignore Kite's requested window position or keep
  launched apps behind it; use a single-window compositor or add your own window
  rules there.
- **Physical access wins.** A user with a keyboard, boot device, or admin
  account can bypass an Electron kiosk. Use a standard user account, firmware
  passwords, and full-disk encryption.
- **Encryption is deterrence, not a vault.** The `electron-store` key is derived
  from machine and user details. It prevents casual reading of settings, not an
  attacker who controls the machine.
- **Child site CSP is intentionally permissive about HTTPS and inline assets**
  to keep approved sites functional. Origin isolation and the navigation
  allow-list are the primary boundaries, not the CSP.
- **Injected Home button can be removed by a hostile page.** `Escape` remains
  available, and the main process still blocks navigation outside the
  allow-list.
- **Power actions trust the OS.** Restart and shut down call
  `systemctl reboot`/`poweroff`, `shutdown`, or `osascript`. The kiosk user must
  be allowed to perform them (for example through polkit), otherwise the
  confirmation appears but the command is refused by the OS.
- **Wi-Fi is open to the child by design.** The home-screen popover can scan,
  join, and disconnect networks without the parent PIN. A child can therefore
  join an arbitrary network, including a hotspot. Use OS/network policy if
  that is not acceptable.
- **Wi-Fi and volume depend on OS tools.** Failures are reported in the UI;
  they do not crash the kiosk.
- **Linux Wi-Fi passwords pass through `nmcli`.** Kite deletes stale
  NetworkManager profiles for an SSID before connecting and after a failed
  attempt, so a mistyped password does not block later retries. The password is
  passed as a command-line argument to `nmcli`, so another process running as
  the same OS user could observe it briefly; keep the kiosk account isolated.
- **The file explorer sees whatever is in Documents and Downloads.** The child
  can read any non-hidden file in those two folders that matches the preview
  rules, including files another app saved there. Keep private material out of
  those folders or use OS permissions. Text previews are capped at 256 KB and
  images at 12 MB; larger files and unsupported formats are listed but not
  shown.
- **Files published from the admin panel are public.** The manifest and file
  bytes are served without device authentication, and Kite writes them to
  `Documents/Kite`. Do not upload private material until the sync API supports
  per-device credentials.
- **Domain blocking is exact-host, not wildcard.** A hosts entry for
  `roblox.com` does not cover `www.roblox.com` or any other subdomain. List every
  hostname that must be blocked. True `*.domain` filtering needs a local DNS
  service or a managed DNS provider and is not part of this version.
- **Domain blocking needs an administrator prompt.** The kiosk user normally does
  not know the administrator password, which is intentional: an adult applies
  the staged list from the parent settings. If the kiosk account is not an
  administrator, the polkit/UAC dialog may require an admin account to
  authenticate or the change may need to be applied from an admin session.
- **The remote sync endpoint is public and unauthenticated.** A change to
  `blockedDomains` is only staged; it cannot execute a command or apply itself.
  A parent still has to approve the privileged write, but the staged list can be
  altered by anyone who controls the endpoint response.
- **Hosts blocking is not a network jail.** Direct-IP connections, a VPN, a
  different DNS resolver, DNS-over-HTTPS inside an app, or a tampered hosts file
  can bypass it. Combine it with OS network policy, a filtering resolver, and
  file/administrator permissions.

## Hardening checklist

Before shipping a device:

- [ ] Use a non-admin OS account for the kiosk user.
- [ ] Configure Assigned Access / Single App Mode / a minimal window manager.
- [ ] Disable physical ports and boot devices where appropriate.
- [ ] Enable full-disk encryption.
- [ ] Code-sign the installer and app.
- [ ] Review the allowed app and website lists.
- [ ] Sync the profile, then apply the staged domain block from **Equipo** and
      confirm the administrator prompt.
- [ ] Create a parent PIN and store it safely.
- [ ] Run the acceptance checklist in `docs/ACCEPTANCE.md`.
