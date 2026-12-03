import {
  buildSyncPayload,
  ProfileError,
  SCHEMA_VERSION,
  validateProfileDraft,
} from '../shared/profile';
import type { ProfileDocument } from '../shared/profile';
import {
  FilePathError,
  normalizeFilePath,
  type FilesResponse,
} from '../shared/files';
import {
  checkPin,
  clearedSessionCookie,
  hasTrustedOrigin,
  isAuthConfigured,
  isAuthenticated,
  isRateLimited,
  sessionCookie,
  SESSION_TTL_SECONDS,
} from './auth';
import {
  deletePublishedFile,
  listPublishedFiles,
  readPublishedFile,
  storePublishedFile,
} from './files';

const PROFILE_KEY = 'profile';
const MAX_BODY_BYTES = 256 * 1024;
const MAX_LOGIN_BODY_BYTES = 4 * 1024;

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
};

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { ...JSON_HEADERS, ...init.headers },
  });
}

function error(message: string, status: number): Response {
  return json({ error: message }, { status });
}

async function readProfile(env: Env): Promise<ProfileDocument | null> {
  const stored = await env.PROFILE.get(PROFILE_KEY, 'json');

  return stored ? (stored as ProfileDocument) : null;
}

async function readBody(request: Request, limit: number): Promise<unknown> {
  const text = await request.text();

  if (new TextEncoder().encode(text).length > limit) {
    throw new ProfileError(
      `La petición supera el tamaño máximo de ${Math.round(limit / 1024)} KiB`,
    );
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new ProfileError('El cuerpo de la petición no es JSON válido');
  }
}

async function requireAdmin(
  request: Request,
  env: Env,
): Promise<Response | null> {
  if (await isAuthenticated(request, env)) {
    return null;
  }

  return json(
    {
      error: 'Inicia sesión con tu PIN para continuar',
      authRequired: true,
    },
    { status: 401 },
  );
}

function parseFileRoute(url: URL): string | null {
  const prefix = '/api/files/';

  if (!url.pathname.startsWith(prefix)) {
    return null;
  }

  const encoded = url.pathname.slice(prefix.length);

  if (encoded.length === 0) {
    return null;
  }

  try {
    return encoded
      .split('/')
      .map((segment) => decodeURIComponent(segment))
      .join('/');
  } catch {
    return null;
  }
}

function fileErrorResponse(cause: FilePathError): Response {
  return error(cause.message, 400);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/health') {
      if (request.method !== 'GET') {
        return error('Método no permitido', 405);
      }

      try {
        const profile = await readProfile(env);

        return json({
          ok: true,
          service: 'kite-admin',
          hasProfile: profile !== null,
          authRequired: isAuthConfigured(env, request),
        });
      } catch {
        return json({
          ok: true,
          service: 'kite-admin',
          hasProfile: false,
          kvAvailable: false,
          authRequired: isAuthConfigured(env, request),
        });
      }
    }

    if (url.pathname === '/api/auth/session') {
      if (request.method !== 'GET') {
        return error('Método no permitido', 405);
      }

      return json({
        authenticated: await isAuthenticated(request, env),
        configured: isAuthConfigured(env, request),
        expiresIn: SESSION_TTL_SECONDS,
      });
    }

    if (url.pathname === '/api/auth/login') {
      if (request.method !== 'POST') {
        return error('Método no permitido', 405);
      }

      if (!hasTrustedOrigin(request)) {
        return error('Origen no permitido', 403);
      }

      if (!isAuthConfigured(env, request)) {
        return json(
          {
            error:
              'La autenticación no está configurada. Define el secreto ADMIN_PIN en el Worker.',
            configured: false,
          },
          { status: 503 },
        );
      }

      if (isRateLimited(request)) {
        return json(
          {
            error:
              'Demasiados intentos de PIN. Espera medio minuto e inténtalo de nuevo.',
          },
          { status: 429, headers: { 'retry-after': '30' } },
        );
      }

      let body: unknown;

      try {
        body = await readBody(request, MAX_LOGIN_BODY_BYTES);
      } catch (cause) {
        return error(
          cause instanceof ProfileError ? cause.message : 'PIN no válido',
          400,
        );
      }

      const pin =
        typeof body === 'object' && body !== null && 'pin' in body
          ? (body as { pin?: unknown }).pin
          : undefined;
      const result = checkPin(request, env, pin);

      if (!result.ok) {
        if (result.reason === 'unconfigured') {
          return json(
            {
              error:
                'La autenticación no está configurada. Define el secreto ADMIN_PIN en el Worker.',
              configured: false,
            },
            { status: 503 },
          );
        }

        if (isRateLimited(request)) {
          return json(
            {
              error:
                'Demasiados intentos de PIN. Espera medio minuto e inténtalo de nuevo.',
            },
            { status: 429, headers: { 'retry-after': '30' } },
          );
        }

        return json(
          { error: 'PIN incorrecto', configured: true },
          { status: 401 },
        );
      }

      const cookie = await sessionCookie(request, env);

      return json(
        { ok: true, expiresIn: SESSION_TTL_SECONDS },
        cookie ? { headers: { 'set-cookie': cookie } } : {},
      );
    }

    if (url.pathname === '/api/auth/logout') {
      if (request.method !== 'POST' && request.method !== 'DELETE') {
        return error('Método no permitido', 405);
      }

      return json(
        { ok: true },
        { headers: { 'set-cookie': clearedSessionCookie(request) } },
      );
    }

    if (url.pathname === '/api/profile') {
      if (request.method === 'GET') {
        const denied = await requireAdmin(request, env);

        if (denied) {
          return denied;
        }

        try {
          return json({ profile: await readProfile(env) });
        } catch (cause) {
          console.error('No se pudo leer el perfil', cause);
          return error('No se pudo leer el perfil publicado', 500);
        }
      }

      if (request.method === 'PUT') {
        if (!hasTrustedOrigin(request)) {
          return error('Origen no permitido', 403);
        }

        const denied = await requireAdmin(request, env);

        if (denied) {
          return denied;
        }

        try {
          const draft = validateProfileDraft(
            await readBody(request, MAX_BODY_BYTES),
          );
          const now = new Date().toISOString();
          const profile: ProfileDocument = {
            ...draft,
            schemaVersion: SCHEMA_VERSION,
            revision: now,
            updatedAt: now,
          };

          await env.PROFILE.put(PROFILE_KEY, JSON.stringify(profile));

          return json({ profile });
        } catch (cause) {
          if (cause instanceof ProfileError) {
            return error(cause.message, 400);
          }

          console.error('No se pudo guardar el perfil', cause);
          return error('No se pudo guardar el perfil', 500);
        }
      }

      return error('Método no permitido', 405);
    }

    if (url.pathname === '/api/sync') {
      if (request.method !== 'GET') {
        return error('Método no permitido', 405);
      }

      try {
        const profile = await readProfile(env);

        if (!profile) {
          return error('Todavía no hay un perfil publicado', 404);
        }

        return new Response(
          JSON.stringify(buildSyncPayload(profile, profile.revision)),
          {
            headers: {
              ...JSON_HEADERS,
              'cache-control': 'no-store',
            },
          },
        );
      } catch (cause) {
        console.error('No se pudo servir el perfil', cause);
        return error('No se pudo servir el perfil', 500);
      }
    }

    if (url.pathname === '/api/files' || url.pathname === '/api/files/') {
      if (request.method !== 'GET') {
        return error('Método no permitido', 405);
      }

      try {
        const files = await listPublishedFiles(env);
        const payload: FilesResponse = { files };

        return json(payload, { headers: { 'cache-control': 'no-store' } });
      } catch (cause) {
        console.error('No se pudo listar los archivos', cause);
        return error('No se pudieron listar los archivos', 500);
      }
    }

    const fileRoute = parseFileRoute(url);

    if (fileRoute !== null) {
      let path: string;

      try {
        path = normalizeFilePath(fileRoute);
      } catch (cause) {
        if (cause instanceof FilePathError) {
          return fileErrorResponse(cause);
        }

        return error('La ruta del archivo no es válida', 400);
      }

      if (request.method === 'GET') {
        try {
          return await readPublishedFile(env, path, request);
        } catch (cause) {
          console.error('No se pudo leer el archivo', cause);
          return error('No se pudo leer el archivo', 500);
        }
      }

      if (
        request.method === 'PUT' ||
        request.method === 'POST' ||
        request.method === 'DELETE'
      ) {
        if (!hasTrustedOrigin(request)) {
          return error('Origen no permitido', 403);
        }

        const denied = await requireAdmin(request, env);

        if (denied) {
          return denied;
        }

        if (request.method === 'DELETE') {
          try {
            await deletePublishedFile(env, path);
            return json({ ok: true, path });
          } catch (cause) {
            console.error('No se pudo borrar el archivo', cause);
            return error('No se pudo borrar el archivo', 500);
          }
        }

        try {
          const result = await storePublishedFile(env, path, request);

          if (!result.ok) {
            return error(result.message, result.status);
          }

          return json({ file: result.file }, { status: 201 });
        } catch (cause) {
          console.error('No se pudo guardar el archivo', cause);
          return error('No se pudo guardar el archivo', 500);
        }
      }

      return error('Método no permitido', 405);
    }

    if (url.pathname.startsWith('/api/files/')) {
      return error('La ruta del archivo no es válida', 400);
    }

    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
