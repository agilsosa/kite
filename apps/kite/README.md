# Kite

> This app lives in the `apps/kite` workspace of the Kite monorepo. Run the
> commands below from this directory, or from the repository root with
> `--workspace=kite`.

Kite is a kiosk-locked desktop launcher for a shared child device. It replaces
the desktop with a small, parent-curated world: a grid of allowed native apps,
an allow-list of HTTPS websites, a built-in Archivos app for Documentos and
Descargas, a taskbar for the running apps, an optional on-screen keyboard,
Wi-Fi setup, and volume control with a hard cap. The interface is in Spanish.

Kite is built with Electron, React, TypeScript, Tailwind CSS v4, Base UI, and
Lucide. All UI copy, accessibility labels, and user-facing errors are in
Spanish, and every icon is drawn with Lucide rather than an emoji. It runs on
Windows and macOS, with Linux supported for development and kiosk deployments
that provide the expected system tools. Each release publishes a Squirrel
installer for Windows plus `.deb` and `.rpm` packages for Linux.

## What it does

- Fills the screen with a frameless window that has no menu, no
  operating-system taskbar entry, and no close button. On Windows it uses OS
  fullscreen so the taskbar is hidden; on Linux it fills the compositor's
  usable area. The window cannot be closed, minimized, or moved by the child.
- Draws its own taskbar along the bottom of the window. It lists every
  launched native app, the Files window, and any built-in fallback website
  window, highlights the focused one, shows the clock, and offers Restart and
  Shut down after an in-app confirmation. Selecting a running app raises its
  existing window instead of starting another copy (`wlrctl` on Wayland,
  `wmctrl` on X11).
- Keeps Kite behind the apps it launches, so a native app opens above the
  launcher. Switching back to Kite or to another app is done from the
  taskbar.
- Blocks window closing, refresh/devtools shortcuts, navigation away from the
  app, `window.open` escapes, downloads, and all permission requests.
- Launches only native apps that a parent added to the allow-list. The renderer
  sends an app ID; the main process resolves the executable path. Firefox is
  added automatically on first run when it is already installed.
- Opens only parent-approved HTTPS origins, first checking the origin and then
  launching it in an installed Chrome (chromeless app window) or Firefox. If
  neither browser is installed, it falls back to a sandboxed, isolated child
  window with a large **Inicio** button that closes on `Escape`.
- Includes a built-in **Archivos** app. It opens its own sandboxed, app-sized
  window above Kite, lists Documents and Downloads in a sidebar, and previews
  pictures and text in a side pane. The renderer never sends a filesystem path,
  only a folder ID and validated relative segments; the main process resolves
  and confines every request. Nothing can be edited, renamed, moved, or deleted
  from Kite. The window appears in the taskbar and closes from its **Inicio**
  button or `Escape`.
- Can show an on-screen keyboard for Kite's own text fields and, when the
  built-in fallback website window is in use, inside allowed websites. A parent
  enables it in **Ajustes de adultos → Equipo**; in a child window a small
  keyboard window opens above the page, and both keyboards type through
  `webContents.sendInputEvent`, so they work without OS-level input tools. It
  is off by default for devices with a physical keyboard. External Chrome and
  Firefox windows are outside Kite's control, so the on-screen keyboard does not
  appear there.
- Scans and joins Wi-Fi networks from a compact popover on the home screen; no
  parent PIN is needed.
- Controls system volume and mute from a compact popover, enforced against a
  parent-set maximum.
- Shows the battery percentage and charging state in the home-screen top bar.
  It reads Linux sysfs (with a UPower fallback) and Windows `Win32_Battery`
  through PowerShell, and stays hidden on machines without a battery.
- Shows a subtle `kite vX.Y.Z` label in the taskbar. Two quick clicks on it
  open the PIN gate; the label itself never reveals the gesture.
  PINs are stored as salted scrypt hashes, and five bad attempts trigger a
  30-second lockout.
- On Windows, checks GitHub Releases for updates, downloads them in the
  background, and installs only when a parent approves the restart from adult
  settings. On Linux, checks for newer releases and installs them through a
  root-owned helper after the same parent approval, then restarts itself. See
  [Publishing updates](docs/UPDATES.md).
- Lets a parent replace the whole child profile (name, volume cap, apps, and
  websites) with JSON from an HTTPS endpoint. The response may also include an
  optional adult PIN. See
  [Remote configuration API](docs/REMOTE-CONFIG.md).
- Mirrors files published by the admin panel into `Documentos/Kite`, including
  updates and deletions. Kite checks automatically after startup and every ten
  minutes, and the parent can force a sync from adult settings.

## Requirements

- Node.js 22 or newer (the project is developed on Node 26 and Electron 45).
- npm.
- Linux only: `alsa-utils` for volume (`amixer`) and NetworkManager for Wi-Fi
  (`nmcli`), if you use those features.

## Development

```bash
npm install
npm start
```

`npm start` runs Electron Forge with the Vite dev server. Set
`KITE_DEVTOOLS=1` to open detached DevTools in development. DevTools are always
disabled in packaged builds.

Quality checks:

```bash
npm run typecheck
npm run lint
npm run lint:fix
```

Package the app for the current platform:

```bash
npm run package
```

Build installers with Electron Forge makers:

```bash
npm run make
```

On Linux, `npm run make:linux` builds both the `.deb` and `.rpm` packages, and
`npm run release:linux` also uploads them to the GitHub Release for the current
version.

Both commands clear `.vite` first. The dev server and the production build share
that output folder, so a stale development bundle could otherwise end up in the
packaged app. Stop `npm start` before packaging for the same reason.

## First run

1. Start Kite. The home screen opens with only the built-in **Archivos** tile;
   the **Sitios web** section stays hidden until a website is added.
2. Click the `kite vX.Y.Z` label in the taskbar three times quickly.
3. Create a 4–8 digit parent PIN. This also unlocks parent settings.
4. Add apps (full executable paths), websites (`https://` origins only), the
   child's name, and a maximum volume.
5. Close settings. The parent session locks immediately.

The PIN is stored in the encrypted Kite configuration. There is no recovery
flow: removing the configuration file resets the PIN and all settings. A parent
can also configure a sync endpoint whose response includes `parentPin`; a
successful sync then replaces the PIN. See
[Remote configuration API](docs/REMOTE-CONFIG.md).

## Project layout

```text
src/
  main/        Electron main process: lifecycle, security, windows, IPC,
               app launcher, Wi-Fi, volume, keyboard input
  preload/     contextBridge API exposed as window.api
  renderer/    React child UI and parent dialogs
  shared/      IPC channel names, shared types, Node module declarations
```

Important modules:

| Path                                   | Responsibility                                     |
| -------------------------------------- | -------------------------------------------------- |
| `src/main/index.ts`                    | App lifecycle, single-instance lock, quit approval |
| `src/main/security.ts`                 | Navigation guards, shortcut blocking, permissions  |
| `src/main/windowRegistry.ts`           | Window registry, work-area layout, child windows   |
| `src/main/taskbar.ts`                  | Taskbar item list and taskbar actions              |
| `src/main/appLauncher.ts`              | Allow-listed native app launching and tracking     |
| `src/main/files.ts`                    | Confined, read-only Documents/Downloads browsing   |
| `src/main/filesSync.ts`                | Mirrors admin-published files into Documents/Kite  |
| `src/renderer/screens/FilesWindow.tsx` | Built-in Files app window with both folders        |
| `src/main/sway.ts`                     | Sway window placement and launched-app reveal      |
| `src/main/power.ts`                    | Restart and shut-down commands                     |
| `src/main/ipcHandlers.ts`              | Typed IPC allow-list, parent session, input checks |
| `src/main/config.ts`                   | Encrypted config, validation, PIN hashing          |
| `src/main/wifi.ts`                     | Linux `nmcli` plus `node-wifi` fallback            |
| `src/main/volume.ts`                   | `easy-volume` wrapper with cap enforcement         |
| `src/main/battery.ts`                  | Battery percentage and charging state per platform |
| `src/main/keyboard.ts`                 | `sendInputEvent` key injection                     |
| `src/main/virtualKeyboard.ts`          | On-screen keyboard window for child web pages      |
| `src/preload/child.ts`                 | Text-field focus reporting inside child windows    |

## Data and credentials

Kite stores its settings with `electron-store` in Electron's `userData`
directory as `kiosk-config.json`. The file is encrypted with a key derived from
the app, user data path, machine hostname, and username. This protects against
casual inspection, not against an attacker who already controls the machine.
Use full-disk encryption and OS accounts for real protection.

Wi-Fi passwords are passed to the operating system when joining a network.
Kite does not store them, and it never returns them to the renderer.

The file explorer does not keep a history or index. It reads the two folders on
demand and sends only the names, sizes, timestamps, and preview bytes needed for
the current screen. Hidden entries, symlinks that point outside the folder, and
files larger than the preview limits are skipped or refused.

Files published from the admin panel are written to the `Kite` folder inside
Documents. Kite keeps a small index in its `userData` directory so it knows
which files it owns: a deletion in the admin panel only removes files Kite
previously synced, never unrelated child files. Manifest paths are validated
again on the device and cannot escape the folder.

## Security and deployment

Electron kiosk mode is only one layer. It cannot stop `Ctrl+Alt+Del`, the
Windows key, macOS task switching, or a user with physical access to the
machine. A complete deployment also locks the operating system to Kite.

- [Security model and limitations](docs/SECURITY.md)
- [Windows, macOS, and Linux deployment](docs/DEPLOYMENT.md)
- [Publishing updates](docs/UPDATES.md)
- [Remote configuration API](docs/REMOTE-CONFIG.md)
- [Acceptance checklist](docs/ACCEPTANCE.md)
- [Windows verification checklist](docs/WINDOWS-VERIFICATION.md)

## Known platform notes

- The taskbar is drawn inside Kite's window, like an application toolbar. When
  a native app covers the bottom of the screen, it hides the taskbar too. Close
  or move the app to see it again, or use the app's own window controls.
- On Sway, Wayland ignores client-requested window positions. Kite asks
  `swaymsg` for the usable workspace, places its window there, and floats and
  sizes native apps when they open so they appear above Kite. Other Wayland
  compositors fall back to their own placement rules.
- Website shortcuts normally open in Chrome or Firefox, which are outside
  Kite's sandbox. Kite only checks the initial URL; the browser can then reach
  any website, so the allow-list no longer limits where the child can go. Keep
  OS-level domain blocking and a filtering resolver in place. The built-in
  fallback child window still enforces the allow-list.
- Native apps launched from Kite are outside Kite's sandbox. Firefox in
  particular is a full browser: it can reach any website, so the website
  allow-list no longer limits where the child can go. Remove it in parent
  settings if that is not acceptable.
- Wi-Fi on Linux is managed directly with `nmcli` so stale NetworkManager
  profiles from a wrong password do not block later attempts. Windows and macOS
  use `node-wifi` (`netsh` and `networksetup`). Scanning may require the app to
  run in a user session with network permissions.
- `easy-volume` uses `amixer` on Linux. Without it, the volume popover reports
  that the system volume cannot be changed.
- Linux packages install to `/usr/lib/kite` and add a `kite` entry to the
  application menu. The package also installs a root-owned update helper and a
  polkit rule, so adult settings can install a newer release after verifying
  its published checksums and restart Kite. If the helper is missing (older
  package), Kite links to the release page instead.
- Some sites refuse to render inside a frame or require permissions Kite
  denies. Add only sites that work without camera, microphone, location, or
  notifications.
- The file explorer uses Electron's Documents and Downloads locations. On Linux
  it reads `user-dirs.dirs` and falls back to `~/Documents` and `~/Downloads`
  when Electron reports the home directory instead. If a folder does not exist,
  the explorer says so instead of creating it. Only the first 500 entries of a
  folder are listed; folders with more entries show a truncation note.
- The Files window is deliberately app-sized (about 86% of the usable area),
  not full-screen, so Kite's taskbar stays visible. On Sway the main process
  floats it, moves it onto Kite's workspace, and focuses it by window title.
- Native child apps can expose their own menus and task switching. Use the
  operating system kiosk configuration, and only add apps that behave well
  full-screen.
