import path from 'node:path';

/**
 * Parsing for `~/.config/user-dirs.dirs`.
 *
 * The file is written by `xdg-user-dirs-update` and uses shell-style values:
 * `XDG_DOCUMENTS_DIR="$HOME/Documents"`. We parse it ourselves because
 * Electron only asks the `xdg-user-dir` binary, which may be missing on
 * minimal kiosk images; in that case Electron silently falls back to
 * `$HOME/Documents`, even when the user's real folder is localized.
 */
export const XDG_USER_DIR_KEYS = {
  documents: 'XDG_DOCUMENTS_DIR',
  downloads: 'XDG_DOWNLOAD_DIR',
} as const;

/** Expands the value formats accepted by `xdg-user-dirs.dirs`. */
export function expandUserDirValue(
  rawValue: string,
  home: string,
): string | null {
  let value = rawValue.trim();

  if (value.startsWith('"')) {
    const closing = value.indexOf('"', 1);
    value = closing === -1 ? value.slice(1) : value.slice(1, closing);
  } else {
    const whitespace = value.search(/\s/u);

    if (whitespace !== -1) {
      value = value.slice(0, whitespace);
    }
  }

  if (
    value === '' ||
    value === '$HOME' ||
    value === '${HOME}' ||
    value === '~'
  ) {
    return path.resolve(home);
  }

  for (const prefix of ['$HOME/', '${HOME}/', '~/']) {
    if (value.startsWith(prefix)) {
      return path.resolve(home, value.slice(prefix.length));
    }
  }

  return path.isAbsolute(value) ? path.normalize(value) : null;
}

/**
 * Returns the configured path for `key`, or `null` when the file does not
 * mention it or uses a format we cannot expand.
 */
export function parseUserDir(
  contents: string,
  key: string,
  home: string,
): string | null {
  for (const rawLine of contents.split('\n')) {
    const line = rawLine.trim();

    if (!line.startsWith(`${key}=`)) {
      continue;
    }

    return expandUserDirValue(line.slice(key.length + 1), home);
  }

  return null;
}
