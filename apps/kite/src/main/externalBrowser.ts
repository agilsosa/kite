import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

type BrowserName = 'chrome' | 'firefox';

interface BrowserCandidate {
  name: BrowserName;
  path: string;
}

/**
 * Names checked on `PATH` on Linux, in preference order. Chrome comes first so
 * a machine with both browsers opens shortcuts in an app-style window.
 */
const LINUX_CHROME = [
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
  'chrome',
];

const LINUX_FIREFOX = ['firefox', 'firefox-esr'];

/** Common install locations that are not always on `PATH` (tarball, Snap). */
const LINUX_CHROME_PATHS = ['/opt/google/chrome/chrome', '/snap/bin/chromium'];
const LINUX_FIREFOX_PATHS = ['/snap/bin/firefox'];

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findOnPath(names: string[]): string | null {
  const directories = (process.env['PATH'] ?? '')
    .split(path.delimiter)
    .filter((directory) => directory.length > 0);

  for (const directory of directories) {
    for (const name of names) {
      const candidate = path.join(directory, name);

      if (isExecutable(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

function windowsBrowserPath(name: BrowserName): string | null {
  const roots = [
    process.env['PROGRAMFILES'],
    process.env['PROGRAMFILES(X86)'],
    process.env['LOCALAPPDATA'],
  ].filter((root): root is string => Boolean(root));

  for (const root of roots) {
    const candidate =
      name === 'chrome'
        ? path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')
        : path.join(root, 'Mozilla Firefox', 'firefox.exe');

    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

function macCandidates(): BrowserCandidate[] {
  const localApplications = path.join(homedir(), 'Applications');

  return [
    {
      name: 'chrome',
      path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    },
    {
      name: 'chrome',
      path: path.join(
        localApplications,
        'Google Chrome.app/Contents/MacOS/Google Chrome',
      ),
    },
    {
      name: 'firefox',
      path: '/Applications/Firefox.app/Contents/MacOS/firefox',
    },
    {
      name: 'firefox',
      path: path.join(localApplications, 'Firefox.app/Contents/MacOS/firefox'),
    },
  ];
}

/** Returns the first installed browser, preferring Chrome over Firefox. */
export function findExternalBrowser(): BrowserCandidate | null {
  if (process.platform === 'darwin') {
    return (
      macCandidates().find((candidate) => existsSync(candidate.path)) ?? null
    );
  }

  if (process.platform === 'win32') {
    const chrome = windowsBrowserPath('chrome');

    if (chrome) {
      return { name: 'chrome', path: chrome };
    }

    const firefox = windowsBrowserPath('firefox');

    return firefox ? { name: 'firefox', path: firefox } : null;
  }

  const chrome =
    findOnPath(LINUX_CHROME) ??
    LINUX_CHROME_PATHS.find((candidate) => isExecutable(candidate)) ??
    null;

  if (chrome) {
    return { name: 'chrome', path: chrome };
  }

  const firefox =
    findOnPath(LINUX_FIREFOX) ??
    LINUX_FIREFOX_PATHS.find((candidate) => isExecutable(candidate)) ??
    null;

  return firefox ? { name: 'firefox', path: firefox } : null;
}

function browserArgs(name: BrowserName, url: string): string[] {
  // Chrome's app mode gives a chromeless window, like the old in-app window.
  // Firefox has no equivalent, so open a dedicated window instead.
  return name === 'chrome' ? [`--app=${url}`] : ['--new-window', url];
}

/**
 * Opens an allowed website in Chrome (app window) or Firefox, whichever is
 * installed first. Resolves `false` when no browser is installed or it fails to
 * start, so the caller can fall back to Kite's built-in window.
 *
 * The URL must be validated by the caller: once the browser owns the page it
 * can navigate anywhere, outside Kite's allowed-origin sandbox.
 */
export function openInExternalBrowser(url: string): Promise<boolean> {
  const browser = findExternalBrowser();

  if (!browser) {
    return Promise.resolve(false);
  }

  return new Promise<boolean>((resolve) => {
    const child = spawn(browser.path, browserArgs(browser.name, url), {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });

    child.once('error', () => resolve(false));
    child.once('spawn', () => {
      child.unref();
      resolve(true);
    });
  });
}
