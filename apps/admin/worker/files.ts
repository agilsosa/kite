import {
  FILE_KEY_PREFIX,
  MAX_FILE_BYTES,
  MAX_MANIFEST_FILES,
  compareFilePaths,
  normalizeFilePath,
  type SyncedFile,
} from '../shared/files';

const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

/**
 * Always download instead of rendering: a file uploaded with an HTML content
 * type must not execute on the admin origin. The RFC 5987 filename handles
 * accents and spaces.
 */
function attachmentDisposition(path: string): string {
  const name = path.split('/').pop() ?? 'archivo';
  const fallback = name.replace(/[^\x20-\x7e]/gu, '_').replace(/["\\]/gu, '_');

  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function toSyncedFile(object: R2Object): SyncedFile {
  return {
    path: object.key.startsWith(FILE_KEY_PREFIX)
      ? object.key.slice(FILE_KEY_PREFIX.length)
      : object.key,
    size: object.size,
    uploadedAt: object.uploaded.toISOString(),
    etag: object.etag,
  };
}

export function objectKey(path: string): string {
  return `${FILE_KEY_PREFIX}${path}`;
}

export async function listPublishedFiles(env: Env): Promise<SyncedFile[]> {
  const files: SyncedFile[] = [];
  let cursor: string | undefined;

  do {
    const page = await env.FILES.list({
      prefix: FILE_KEY_PREFIX,
      cursor,
      limit: 1000,
    });

    for (const object of page.objects) {
      if (object.key.length <= FILE_KEY_PREFIX.length) {
        continue;
      }

      try {
        normalizeFilePath(object.key.slice(FILE_KEY_PREFIX.length));
      } catch {
        // Ignore stray objects that do not follow the public path contract.
        continue;
      }

      files.push(toSyncedFile(object));

      if (files.length >= MAX_MANIFEST_FILES) {
        cursor = undefined;
        break;
      }
    }

    cursor =
      files.length >= MAX_MANIFEST_FILES
        ? undefined
        : page.truncated
          ? page.cursor
          : undefined;
  } while (cursor);

  files.sort((a, b) => compareFilePaths(a.path, b.path));

  return files;
}

export async function readPublishedFile(
  env: Env,
  path: string,
  request: Request,
): Promise<Response> {
  const object = await env.FILES.get(objectKey(path));

  if (!object) {
    return new Response(JSON.stringify({ error: 'El archivo no existe' }), {
      status: 404,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }

  const ifNoneMatch = request.headers.get('if-none-match');

  if (
    ifNoneMatch &&
    (ifNoneMatch === object.httpEtag || ifNoneMatch === `"${object.etag}"`)
  ) {
    return new Response(null, {
      status: 304,
      headers: {
        etag: object.httpEtag,
        'cache-control': 'no-store',
      },
    });
  }

  const headers = new Headers();

  headers.set('etag', object.httpEtag);
  headers.set('cache-control', 'no-store');
  headers.set('content-length', String(object.size));
  headers.set('x-content-type-options', 'nosniff');
  headers.set('content-disposition', attachmentDisposition(path));
  headers.set(
    'content-type',
    object.httpMetadata?.contentType ?? DEFAULT_CONTENT_TYPE,
  );

  return new Response(object.body, { headers });
}

export type StoreFileResult =
  | { ok: true; file: SyncedFile }
  | { ok: false; status: number; message: string };

export async function storePublishedFile(
  env: Env,
  path: string,
  request: Request,
): Promise<StoreFileResult> {
  const contentLength = Number(request.headers.get('content-length'));

  if (Number.isFinite(contentLength) && contentLength > MAX_FILE_BYTES) {
    return {
      ok: false,
      status: 413,
      message: `El archivo supera el límite de ${MAX_FILE_BYTES / (1024 * 1024)} MiB`,
    };
  }

  let body: ArrayBuffer;

  try {
    body = await request.arrayBuffer();
  } catch {
    return {
      ok: false,
      status: 400,
      message: 'No se pudo leer el archivo subido',
    };
  }

  if (body.byteLength === 0) {
    return {
      ok: false,
      status: 400,
      message: 'El archivo está vacío',
    };
  }

  if (body.byteLength > MAX_FILE_BYTES) {
    return {
      ok: false,
      status: 413,
      message: `El archivo supera el límite de ${MAX_FILE_BYTES / (1024 * 1024)} MiB`,
    };
  }

  const contentType =
    request.headers.get('content-type')?.split(';')[0]?.trim() ||
    DEFAULT_CONTENT_TYPE;

  const object = await env.FILES.put(objectKey(path), body, {
    httpMetadata: { contentType },
  });

  return { ok: true, file: toSyncedFile(object) };
}

export async function deletePublishedFile(
  env: Env,
  path: string,
): Promise<void> {
  await env.FILES.delete(objectKey(path));
}
