/**
 * Contract for the files that the admin panel publishes to Kite devices.
 *
 * Files are stored in R2 under a private key prefix and mirrored to the
 * `Kite` folder inside each device's Documents directory. The manifest is
 * public because the kiosk does not authenticate to the sync API yet; the
 * upload and delete endpoints require the admin session.
 */

export const FILE_KEY_PREFIX = 'files/';
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_FILE_PATH_LENGTH = 255;
export const MAX_FILE_NAME_LENGTH = 180;
export const MAX_FILE_SEGMENTS = 12;
export const MAX_MANIFEST_FILES = 2000;

export interface SyncedFile {
  path: string;
  size: number;
  uploadedAt: string;
  etag: string;
}

export interface FilesResponse {
  files: SyncedFile[];
}

export class FilePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FilePathError';
  }
}

function fail(message: string): never {
  throw new FilePathError(message);
}

/**
 * Normalize and validate a path relative to the Kite folder. The path uses
 * forward slashes on every platform; Kite joins the segments with its own
 * separator when writing to disk.
 */
export function normalizeFilePath(value: unknown): string {
  if (typeof value !== 'string') {
    fail('La ruta del archivo no es válida');
  }

  if (value.length === 0 || value.length > MAX_FILE_PATH_LENGTH) {
    fail(
      `La ruta del archivo debe tener entre 1 y ${MAX_FILE_PATH_LENGTH} caracteres`,
    );
  }

  const segments = value.split('/');

  if (segments.length > MAX_FILE_SEGMENTS) {
    fail(
      `La ruta del archivo no puede tener más de ${MAX_FILE_SEGMENTS} niveles`,
    );
  }

  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment.length > MAX_FILE_NAME_LENGTH ||
      segment === '.' ||
      segment === '..' ||
      segment.startsWith('.') ||
      segment.includes('\\') ||
      // Control characters are rejected so a manifest cannot smuggle
      // newlines or terminal escapes into the device.
      [...segment].some((character) => character.charCodeAt(0) < 0x20)
    ) {
      fail('La ruta del archivo no es válida');
    }
  }

  return segments.join('/');
}

/** Build the public URL of a published file. */
export function fileDownloadPath(path: string): string {
  const encoded = path.split('/').map(encodeURIComponent).join('/');

  return `/api/files/${encoded}`;
}

export function compareFilePaths(a: string, b: string): number {
  return a.localeCompare(b, undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}
