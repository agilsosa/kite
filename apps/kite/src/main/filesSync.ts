import { app, net } from 'electron';
import {
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rmdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import type {
  FileSyncInfo,
  FileSyncResult,
  SyncedFileEntry,
} from '../shared/types';
import { getSyncInfo } from './config';
import { getDocumentsRootPath } from './files';
import { normalizeSyncEndpoint } from './remoteConfig';

const FOLDER_NAME = 'Kite';
const STATE_FILE = 'file-sync-state.json';
const MANIFEST_PATH = '/api/files';
const MAX_FILES = 2000;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 30_000;
const AUTO_SYNC_INTERVAL_MS = 10 * 60 * 1000;
const STATE_VERSION = 1;

interface FileSyncState {
  version: number;
  endpoint: string | null;
  files: Record<string, string>;
  lastSyncedAt: number | null;
}

const EMPTY_STATE: FileSyncState = {
  version: STATE_VERSION,
  endpoint: null,
  files: {},
  lastSyncedAt: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInsideRoot(root: string, target: string): boolean {
  const relative = path.relative(root, target);

  return (
    relative === '' ||
    (relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

function errorCode(cause: unknown): string {
  return isRecord(cause) && 'code' in cause ? String(cause.code) : '';
}

/** Validate a manifest path before it is joined to the local folder. */
function parseRelativePath(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 255) {
    throw new Error('El servidor envió una ruta de archivo no válida');
  }

  const segments = value.split('/');

  if (segments.length > 12) {
    throw new Error('El servidor envió una ruta de archivo demasiado profunda');
  }

  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment.length > 180 ||
      segment === '.' ||
      segment === '..' ||
      segment.startsWith('.') ||
      segment.includes('\\') ||
      [...segment].some((character) => character.charCodeAt(0) < 0x20)
    ) {
      throw new Error('El servidor envió una ruta de archivo no válida');
    }
  }

  return segments.join('/');
}

function parseManifest(value: unknown): SyncedFileEntry[] {
  if (!isRecord(value) || !Array.isArray(value.files)) {
    throw new Error('El servidor no devolvió una lista de archivos válida');
  }

  if (value.files.length > MAX_FILES) {
    throw new Error(
      `El servidor devolvió más de ${MAX_FILES} archivos, que es el máximo permitido`,
    );
  }

  const seen = new Set<string>();

  return value.files.map((entry) => {
    if (!isRecord(entry)) {
      throw new Error('El servidor devolvió una entrada de archivo no válida');
    }

    const relativePath = parseRelativePath(entry.path);

    if (seen.has(relativePath)) {
      throw new Error(
        `El servidor devolvió la ruta "${relativePath}" más de una vez`,
      );
    }

    seen.add(relativePath);

    if (
      typeof entry.size !== 'number' ||
      !Number.isInteger(entry.size) ||
      entry.size < 0 ||
      entry.size > MAX_FILE_BYTES
    ) {
      throw new Error(`El tamaño de "${relativePath}" no es válido`);
    }

    if (
      typeof entry.etag !== 'string' ||
      entry.etag.length === 0 ||
      entry.etag.length > 200
    ) {
      throw new Error(`La versión de "${relativePath}" no es válida`);
    }

    return {
      path: relativePath,
      size: entry.size,
      uploadedAt: typeof entry.uploadedAt === 'string' ? entry.uploadedAt : '',
      etag: entry.etag,
    };
  });
}

async function readLimitedResponse(
  response: Response,
  limit: number,
): Promise<Uint8Array> {
  const contentLength = Number(response.headers.get('content-length'));

  if (Number.isFinite(contentLength) && contentLength > limit) {
    throw new Error('La respuesta del servidor es demasiado grande');
  }

  const buffer = new Uint8Array(await response.arrayBuffer());

  if (buffer.byteLength > limit) {
    throw new Error('La respuesta del servidor es demasiado grande');
  }

  return buffer;
}

async function fetchManifest(endpoint: string): Promise<SyncedFileEntry[]> {
  const manifestUrl = new URL(MANIFEST_PATH, endpoint).toString();
  let response: Response;

  try {
    response = await net.fetch(manifestUrl, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : 'error de red';

    throw new Error(
      `No se pudo conectar con el servidor de archivos: ${detail}`,
    );
  }

  if (response.url) {
    normalizeSyncEndpoint(response.url);
  }

  if (!response.ok) {
    throw new Error(
      `El servidor de archivos respondió con HTTP ${response.status}`,
    );
  }

  const bytes = await readLimitedResponse(response, MAX_MANIFEST_BYTES);
  let raw: unknown;

  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('El servidor de archivos no devolvió JSON válido');
  }

  return parseManifest(raw);
}

function statePath(): string {
  return path.join(app.getPath('userData'), STATE_FILE);
}

async function readState(): Promise<FileSyncState> {
  try {
    const parsed = JSON.parse(await readFile(statePath(), 'utf8')) as unknown;

    if (
      isRecord(parsed) &&
      parsed.version === STATE_VERSION &&
      isRecord(parsed.files)
    ) {
      const files: Record<string, string> = {};

      for (const [key, value] of Object.entries(parsed.files)) {
        if (typeof value === 'string') {
          files[key] = value;
        }
      }

      return {
        version: STATE_VERSION,
        endpoint: typeof parsed.endpoint === 'string' ? parsed.endpoint : null,
        files,
        lastSyncedAt:
          typeof parsed.lastSyncedAt === 'number' ? parsed.lastSyncedAt : null,
      };
    }
  } catch {
    // A missing or corrupt state file only means every file is downloaded
    // again; it is not fatal.
  }

  return { ...EMPTY_STATE, files: {} };
}

async function writeState(state: FileSyncState): Promise<void> {
  const target = statePath();
  const temporary = `${target}.tmp`;

  await writeFile(temporary, JSON.stringify(state, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });

  try {
    // POSIX replaces the destination atomically.
    await rename(temporary, target);
  } catch {
    // Windows refuses to replace an existing file, so remove it first.
    await rm(target, { force: true });
    await rename(temporary, target);
  }
}

export async function getFileSyncFolderPath(): Promise<string> {
  return path.join(await getDocumentsRootPath(), FOLDER_NAME);
}

async function ensureRoot(): Promise<string> {
  const folder = await getFileSyncFolderPath();

  await mkdir(folder, { recursive: true });

  return realpath(folder);
}

function resolveTarget(root: string, relativePath: string): string {
  const target = path.join(root, ...relativePath.split('/'));

  if (!isInsideRoot(root, target)) {
    throw new Error(
      'El servidor envió una ruta de archivo fuera de la carpeta',
    );
  }

  return target;
}

async function prepareTarget(
  root: string,
  relativePath: string,
): Promise<string> {
  const target = resolveTarget(root, relativePath);
  const parent = path.dirname(target);

  await mkdir(parent, { recursive: true });

  const parentReal = await realpath(parent);

  if (!isInsideRoot(root, parentReal)) {
    throw new Error('La carpeta de destino apunta fuera de Kite');
  }

  return path.join(parentReal, path.basename(target));
}

async function writeFileAtomic(
  root: string,
  relativePath: string,
  data: Uint8Array,
): Promise<void> {
  const target = await prepareTarget(root, relativePath);
  const temporary = `${target}.kite-${process.pid}-${Date.now()}`;

  try {
    await writeFile(temporary, data);

    const existing = await readTargetInfo(target);

    if (
      existing &&
      (existing.kind === 'directory' || existing.kind === 'other')
    ) {
      throw new Error(`Hay un elemento incompatible llamado "${relativePath}"`);
    }

    if (existing && (existing.kind === 'symlink' || existing.kind === 'file')) {
      await rm(target, { force: true });
    }

    await rename(temporary, target);
  } catch (cause) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw cause;
  }
}

interface TargetInfo {
  kind: 'file' | 'directory' | 'symlink' | 'other';
  size: number;
}

async function readTargetInfo(target: string): Promise<TargetInfo | null> {
  try {
    const info = await lstat(target);
    const kind = info.isSymbolicLink()
      ? 'symlink'
      : info.isDirectory()
        ? 'directory'
        : info.isFile()
          ? 'file'
          : 'other';

    return { kind, size: info.size };
  } catch (cause) {
    if (errorCode(cause) === 'ENOENT') {
      return null;
    }

    throw cause;
  }
}

async function removeTarget(
  root: string,
  relativePath: string,
): Promise<boolean> {
  const target = resolveTarget(root, relativePath);
  const info = await readTargetInfo(target);

  if (!info || info.kind === 'directory' || info.kind === 'other') {
    return false;
  }

  await rm(target, { force: true });
  await removeEmptyParents(root, path.dirname(target));

  return true;
}

async function removeEmptyParents(root: string, start: string): Promise<void> {
  let directory = start;

  while (directory !== root && isInsideRoot(root, directory)) {
    try {
      await rmdir(directory);
    } catch {
      return;
    }

    directory = path.dirname(directory);
  }
}

async function downloadFile(
  endpoint: string,
  entry: SyncedFileEntry,
  root: string,
): Promise<void> {
  const url = new URL(
    `${MANIFEST_PATH}/${entry.path
      .split('/')
      .map((segment) => encodeURIComponent(segment))
      .join('/')}`,
    endpoint,
  ).toString();

  let response: Response;

  try {
    response = await net.fetch(url, {
      headers: { accept: 'application/octet-stream' },
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : 'error de red';

    throw new Error(`No se pudo descargar "${entry.path}": ${detail}`);
  }

  if (response.url) {
    normalizeSyncEndpoint(response.url);
  }

  if (!response.ok) {
    throw new Error(
      `No se pudo descargar "${entry.path}": HTTP ${response.status}`,
    );
  }

  const bytes = await readLimitedResponse(response, MAX_FILE_BYTES);

  if (bytes.byteLength !== entry.size) {
    throw new Error(
      `El archivo "${entry.path}" llegó incompleto (${bytes.byteLength} de ${entry.size} bytes)`,
    );
  }

  await writeFileAtomic(root, entry.path, bytes);
}

function infoFromState(
  endpoint: string | null,
  state: FileSyncState,
  folder: string,
): FileSyncInfo {
  return {
    endpoint,
    folder,
    lastSyncedAt: state.lastSyncedAt,
    fileCount: Object.keys(state.files).length,
  };
}

export async function getFileSyncStatus(): Promise<FileSyncInfo> {
  const state = await readState();
  const endpoint = getSyncInfo().endpoint;
  const folder = await getFileSyncFolderPath();

  return infoFromState(endpoint ?? state.endpoint, state, folder);
}

/**
 * Mirror the published files into Documents/Kite. Files are downloaded when
 * their ETag or size changes, missing files are downloaded again, and files
 * removed from the manifest are deleted only after every download succeeds.
 */
async function performFileSync(rawEndpoint: unknown): Promise<FileSyncResult> {
  const endpoint = normalizeSyncEndpoint(rawEndpoint);

  if (!endpoint) {
    throw new Error('Introduce la dirección de la API');
  }

  const manifest = await fetchManifest(endpoint);
  const root = await ensureRoot();
  const folder = await getFileSyncFolderPath();
  const previous = await readState();
  const comparable = previous.endpoint === endpoint ? previous.files : {};
  const nextFiles: Record<string, string> = {};
  const failures: string[] = [];
  let downloaded = 0;
  let unchanged = 0;

  for (const entry of manifest) {
    const target = resolveTarget(root, entry.path);
    const info = await readTargetInfo(target);

    if (
      info?.kind === 'file' &&
      info.size === entry.size &&
      comparable[entry.path] === entry.etag
    ) {
      nextFiles[entry.path] = entry.etag;
      unchanged += 1;
      continue;
    }

    try {
      await downloadFile(endpoint, entry, root);
      nextFiles[entry.path] = entry.etag;
      downloaded += 1;
    } catch (cause) {
      failures.push(
        cause instanceof Error
          ? cause.message
          : `No se pudo descargar "${entry.path}"`,
      );
    }
  }

  if (failures.length > 0) {
    throw new Error(
      failures.length === 1
        ? failures[0]
        : `No se pudieron sincronizar ${failures.length} archivos. ${failures[0]}`,
    );
  }

  const remotePaths = new Set(manifest.map((entry) => entry.path));
  let deleted = 0;

  for (const relativePath of Object.keys(previous.files)) {
    if (remotePaths.has(relativePath)) {
      continue;
    }

    try {
      if (await removeTarget(root, relativePath)) {
        deleted += 1;
      }
    } catch (cause) {
      failures.push(
        cause instanceof Error
          ? cause.message
          : `No se pudo borrar "${relativePath}"`,
      );
    }
  }

  if (failures.length > 0) {
    throw new Error(
      failures.length === 1
        ? failures[0]
        : `No se pudieron borrar ${failures.length} archivos. ${failures[0]}`,
    );
  }

  const state: FileSyncState = {
    version: STATE_VERSION,
    endpoint,
    files: nextFiles,
    lastSyncedAt: Date.now(),
  };

  await writeState(state);

  return {
    info: infoFromState(endpoint, state, folder),
    downloaded,
    deleted,
    unchanged,
  };
}

// The scheduler and the parent's manual button share the same folder and state
// file, so runs are queued instead of racing each other.
let syncQueue: Promise<unknown> = Promise.resolve();

export function syncFilesFromEndpoint(
  rawEndpoint: unknown,
): Promise<FileSyncResult> {
  const run = syncQueue.then(
    () => performFileSync(rawEndpoint),
    () => performFileSync(rawEndpoint),
  );

  syncQueue = run.catch(() => undefined);

  return run;
}

/**
 * Keep the shared folder reasonably fresh without requiring the parent to open
 * settings. Failures are only logged; a missing network must not disturb the
 * kiosk.
 */
export function startFileSyncScheduler(): () => void {
  let stopped = false;
  let running = false;

  const tick = async () => {
    if (stopped || running) {
      return;
    }

    const endpoint = getSyncInfo().endpoint;

    if (!endpoint) {
      return;
    }

    running = true;

    try {
      await syncFilesFromEndpoint(endpoint);
    } catch (cause) {
      console.error(
        'No se pudieron sincronizar los archivos compartidos',
        cause,
      );
    } finally {
      running = false;
    }
  };

  const firstRun = setTimeout(() => void tick(), 30_000);
  const timer = setInterval(() => void tick(), AUTO_SYNC_INTERVAL_MS);

  timer.unref?.();
  firstRun.unref?.();

  return () => {
    stopped = true;
    clearTimeout(firstRun);
    clearInterval(timer);
  };
}
