import type { ProfileDocument, ProfileDraft } from '../shared/profile';
import { fileDownloadPath } from '../shared/files';
import type { FilesResponse, SyncedFile } from '../shared/files';

interface ProfileResponse {
  profile: ProfileDocument | null;
}

export interface SessionResponse {
  authenticated: boolean;
  configured: boolean;
  expiresIn: number;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function messageFromPayload(payload: unknown, fallback: string): string {
  if (
    typeof payload === 'object' &&
    payload !== null &&
    'error' in payload &&
    typeof payload.error === 'string'
  ) {
    return payload.error;
  }

  return fallback;
}

async function readPayload(response: Response): Promise<unknown> {
  return response.json().catch(() => null);
}

async function requestJson(
  input: string,
  init: RequestInit,
  fallback: string,
): Promise<unknown> {
  const response = await fetch(input, {
    ...init,
    headers: {
      accept: 'application/json',
      ...init.headers,
    },
  });
  const payload = await readPayload(response);

  if (!response.ok) {
    throw new ApiError(
      messageFromPayload(payload, `${fallback} (HTTP ${response.status})`),
      response.status,
    );
  }

  return payload;
}

export async function fetchSession(): Promise<SessionResponse> {
  const payload = await requestJson(
    '/api/auth/session',
    { headers: { accept: 'application/json' } },
    'No se pudo comprobar la sesión',
  );

  return payload as SessionResponse;
}

export async function login(pin: string): Promise<SessionResponse> {
  await requestJson(
    '/api/auth/login',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin }),
    },
    'No se pudo iniciar sesión',
  );

  return fetchSession();
}

export async function logout(): Promise<void> {
  await requestJson(
    '/api/auth/logout',
    { method: 'POST' },
    'No se pudo cerrar la sesión',
  );
}

export async function fetchProfile(): Promise<ProfileResponse> {
  const payload = await requestJson(
    '/api/profile',
    { headers: { accept: 'application/json' } },
    'No se pudo cargar el perfil',
  );

  return payload as ProfileResponse;
}

export async function saveProfile(
  draft: ProfileDraft,
): Promise<ProfileDocument> {
  const payload = await requestJson(
    '/api/profile',
    {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(draft),
    },
    'No se pudo guardar el perfil',
  );

  if (typeof payload === 'object' && payload !== null && 'profile' in payload) {
    return payload.profile as ProfileDocument;
  }

  throw new Error('El servidor no devolvió el perfil guardado');
}

export async function fetchFiles(): Promise<SyncedFile[]> {
  const payload = (await requestJson(
    '/api/files',
    { headers: { accept: 'application/json' } },
    'No se pudieron cargar los archivos',
  )) as FilesResponse;

  return payload.files;
}

export async function uploadFile(
  file: File,
  path = file.name,
): Promise<SyncedFile> {
  const response = await fetch(fileDownloadPath(path), {
    method: 'PUT',
    headers: {
      accept: 'application/json',
      'content-type': file.type || 'application/octet-stream',
    },
    body: file,
  });
  const payload = await readPayload(response);

  if (!response.ok) {
    throw new ApiError(
      messageFromPayload(
        payload,
        `No se pudo subir el archivo (HTTP ${response.status})`,
      ),
      response.status,
    );
  }

  if (typeof payload === 'object' && payload !== null && 'file' in payload) {
    return payload.file as SyncedFile;
  }

  throw new Error('El servidor no devolvió el archivo guardado');
}

export async function deleteFile(path: string): Promise<void> {
  await requestJson(
    fileDownloadPath(path),
    { method: 'DELETE' },
    'No se pudo borrar el archivo',
  );
}
