import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import {
  getConfig,
  normalizeBlockedDomains,
  setBlockedDomainsAppliedAt,
} from './config';
import type { SystemBlockStatus } from '../shared/types';

export const BLOCK_MARKER_BEGIN = '# BEGIN KITE MANAGED BLOCK';
export const BLOCK_MARKER_END = '# END KITE MANAGED BLOCK';

/** Installed root-owned by the Debian/RPM post-install script. */
const LINUX_HELPER_PATH = '/usr/lib/kite/kite-block';
const PKEXEC_PATH = '/usr/bin/pkexec';
const PROCESS_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_PROCESS_OUTPUT = 256 * 1024;
const EXIT_CANCELLED = 122;

const HOSTNAME =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

interface SupportInfo {
  supported: boolean;
  detail: string | null;
}

interface ProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

interface ManagedHosts {
  domains: string[];
  error: string | null;
}

function hostsPath(): string {
  if (process.platform === 'win32') {
    return path.join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'drivers',
      'etc',
      'hosts',
    );
  }

  return '/etc/hosts';
}

function windowsHelperPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'windows', 'kite-block.ps1')
    : path.join(app.getAppPath(), 'build', 'windows', 'kite-block.ps1');
}

function macosHelperPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'macos', 'kite-block')
    : path.join(app.getAppPath(), 'build', 'macos', 'kite-block');
}

function sameDomains(left: string[], right: string[]): boolean {
  return (
    left.length === right.length &&
    left.every((domain, index) => domain === right[index])
  );
}

function sortedDomains(value: string[]): string[] {
  return [...new Set(value)].sort();
}

/**
 * Read only the entries inside the Kite-managed block. Existing lines outside
 * the markers are ignored, so Kite never reports or removes another tool's
 * hosts entries.
 */
export function parseManagedDomains(text: string): string[] {
  const domains = new Set<string>();
  let inside = false;

  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();

    if (line === BLOCK_MARKER_BEGIN) {
      inside = true;
      continue;
    }

    if (line === BLOCK_MARKER_END) {
      inside = false;
      continue;
    }

    if (!inside || line.length === 0 || line.startsWith('#')) {
      continue;
    }

    const [address, hostname] = line.split(/\s+/u);

    if (!address || !hostname) {
      continue;
    }

    const normalized = hostname.toLowerCase();

    if (HOSTNAME.test(normalized)) {
      domains.add(normalized);
    }
  }

  return [...domains].sort();
}

async function readManagedDomains(): Promise<ManagedHosts> {
  try {
    const text = await readFile(hostsPath(), 'utf8');

    return { domains: parseManagedDomains(text), error: null };
  } catch (cause) {
    return {
      domains: [],
      error:
        cause instanceof Error && cause.message
          ? `No se pudo leer el archivo de hosts: ${cause.message}`
          : 'No se pudo leer el archivo de hosts.',
    };
  }
}

async function getSupport(): Promise<SupportInfo> {
  if (process.platform === 'linux') {
    try {
      const stats = await stat(LINUX_HELPER_PATH);

      if (stats.uid !== 0 || (stats.mode & 0o022) !== 0) {
        return {
          supported: false,
          detail:
            'El asistente de bloqueo no pertenece a root o es escribible por otros usuarios.',
        };
      }
    } catch {
      return {
        supported: false,
        detail:
          'Este equipo no tiene instalado el asistente de bloqueo. Instala el paquete .deb o .rpm de Kite.',
      };
    }

    if (!existsSync(PKEXEC_PATH)) {
      return {
        supported: false,
        detail:
          'Falta pkexec. Instala polkit para poder pedir la contraseña de administrador.',
      };
    }

    return { supported: true, detail: null };
  }

  if (process.platform === 'win32') {
    if (!existsSync(windowsHelperPath())) {
      return {
        supported: false,
        detail:
          'Esta instalación de Kite no incluye el asistente de bloqueo de Windows.',
      };
    }

    return { supported: true, detail: null };
  }

  if (process.platform === 'darwin') {
    if (!existsSync(macosHelperPath()) || !existsSync('/usr/bin/osascript')) {
      return {
        supported: false,
        detail:
          'Esta instalación de Kite no incluye el asistente de bloqueo de macOS.',
      };
    }

    return { supported: true, detail: null };
  }

  return {
    supported: false,
    detail:
      'El bloqueo de dominios en el sistema no está disponible en esta plataforma.',
  };
}

function stripPrefix(value: string, prefix: string): string {
  return value.replace(new RegExp(`^${prefix}\\s*`, 'u'), '').trim();
}

function failureMessage(
  result: ProcessResult,
  cancelledMessage: string,
): string | null {
  if (result.code === 0) {
    return null;
  }

  if (
    result.code === 126 ||
    result.code === EXIT_CANCELLED ||
    /user cancel+ed|\(-128\)/iu.test(result.stderr)
  ) {
    return cancelledMessage;
  }

  const detail = result.stderr
    .trim()
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1);

  if (detail) {
    return stripPrefix(detail, 'kite-block:');
  }

  return `El asistente de bloqueo terminó con el código ${result.code ?? 'desconocido'}.`;
}

function runProcess(
  command: string,
  args: string[],
  options: { input?: string; timeoutMs?: number } = {},
): Promise<ProcessResult> {
  const timeoutMs = options.timeoutMs ?? PROCESS_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const settle = (action: () => void) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        action();
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      // Give the helper a moment to exit, then stop waiting on it.
      setTimeout(() => child.kill('SIGKILL'), 2000).unref();
    }, timeoutMs);
    timer.unref();

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_PROCESS_OUTPUT) {
        stdout += chunk.toString('utf8');
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_PROCESS_OUTPUT) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (cause) => {
      settle(() => reject(cause));
    });

    child.on('close', (code) => {
      settle(() => {
        if (timedOut) {
          reject(
            new Error(
              'La operación de bloqueo tardó demasiado y se canceló. Inténtalo de nuevo.',
            ),
          );
          return;
        }

        resolve({ code, stdout, stderr });
      });
    });

    // A helper that exits early may close stdin; that is not an actionable
    // error for the caller.
    child.stdin?.on('error', () => undefined);

    if (options.input !== undefined) {
      child.stdin?.end(options.input);
    } else {
      child.stdin?.end();
    }
  });
}

async function runLinuxHelper(
  mode: 'apply' | 'clear',
  domains: string[],
): Promise<void> {
  const result = await runProcess(PKEXEC_PATH, [LINUX_HELPER_PATH, mode], {
    input: mode === 'apply' ? `${domains.join('\n')}\n` : undefined,
  });
  const failure = failureMessage(
    result,
    'No se autorizó el cambio. Introduce la contraseña de administrador del equipo.',
  );

  if (failure) {
    throw new Error(failure);
  }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function appleScriptString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

async function runDarwinHelper(
  mode: 'apply' | 'clear',
  domains: string[],
): Promise<void> {
  const helper = macosHelperPath();
  let requestPath: string | null = null;

  try {
    let command = `${shellQuote(helper)} ${mode}`;

    if (mode === 'apply') {
      requestPath = path.join(
        app.getPath('userData'),
        'kite-block-request.txt',
      );
      await writeFile(requestPath, `${domains.join('\n')}\n`, 'utf8');
      command += ` ${shellQuote(requestPath)}`;
    }

    const script = `do shell script ${appleScriptString(command)} with administrator privileges`;
    const result = await runProcess('/usr/bin/osascript', ['-e', script]);
    const failure = failureMessage(
      result,
      'No se autorizó el cambio. Introduce la contraseña de administrador del equipo.',
    );

    if (failure) {
      throw new Error(failure);
    }
  } finally {
    if (requestPath) {
      await rm(requestPath, { force: true }).catch(() => undefined);
    }
  }
}

async function runWindowsHelper(
  mode: 'apply' | 'clear',
  domains: string[],
): Promise<void> {
  const helper = windowsHelperPath();
  let requestPath: string | null = null;

  try {
    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      helper,
      '-Mode',
      mode,
    ];

    if (mode === 'apply') {
      requestPath = path.join(
        app.getPath('userData'),
        'kite-block-request.txt',
      );
      await writeFile(requestPath, `${domains.join('\n')}\n`, 'utf8');
      args.push('-RequestPath', requestPath);
    }

    const result = await runProcess('powershell.exe', args);
    const failure = failureMessage(
      result,
      'No se autorizó el cambio. Acepta el aviso de control de cuentas de usuario.',
    );

    if (failure) {
      throw new Error(failure);
    }
  } finally {
    if (requestPath) {
      await rm(requestPath, { force: true }).catch(() => undefined);
    }
  }
}

async function runHelper(
  mode: 'apply' | 'clear',
  domains: string[],
): Promise<void> {
  if (process.platform === 'linux') {
    await runLinuxHelper(mode, domains);
    return;
  }

  if (process.platform === 'win32') {
    await runWindowsHelper(mode, domains);
    return;
  }

  if (process.platform === 'darwin') {
    await runDarwinHelper(mode, domains);
    return;
  }

  throw new Error('El bloqueo de dominios en el sistema no está disponible.');
}

async function requireSupport(): Promise<void> {
  const support = await getSupport();

  if (!support.supported) {
    throw new Error(
      support.detail ?? 'Este equipo no puede aplicar el bloqueo de dominios.',
    );
  }
}

async function assertApplied(expected: string[]): Promise<void> {
  const managed = await readManagedDomains();

  if (managed.error) {
    throw new Error(managed.error);
  }

  if (!sameDomains(sortedDomains(expected), managed.domains)) {
    throw new Error(
      'El sistema no confirmó el bloqueo. Revisa los permisos del archivo de hosts e inténtalo de nuevo.',
    );
  }
}

export async function getSystemBlockStatus(): Promise<SystemBlockStatus> {
  const config = getConfig();
  const desiredDomains = sortedDomains(config.blockedDomains);
  const [support, managed] = await Promise.all([
    getSupport(),
    readManagedDomains(),
  ]);

  return {
    supported: support.supported,
    desiredDomains,
    appliedDomains: managed.domains,
    appliedAt: config.blockedDomainsAppliedAt,
    pending: !sameDomains(desiredDomains, managed.domains),
    detail: support.detail ?? managed.error,
  };
}

/**
 * Apply the staged list from the remote profile. The argument comes from the
 * validated configuration, not from the renderer, so a compromised page cannot
 * ask the privileged helper to block an arbitrary hostname.
 */
export async function applySystemBlock(): Promise<SystemBlockStatus> {
  await requireSupport();

  const domains = sortedDomains(getConfig().blockedDomains);
  const normalized = normalizeBlockedDomains(domains);

  if (normalized.length === 0) {
    await runHelper('clear', []);
    await assertApplied([]);
    setBlockedDomainsAppliedAt(null);
    return getSystemBlockStatus();
  }

  await runHelper('apply', normalized);
  await assertApplied(normalized);
  setBlockedDomainsAppliedAt(Date.now());

  return getSystemBlockStatus();
}

export async function clearSystemBlock(): Promise<SystemBlockStatus> {
  await requireSupport();
  await runHelper('clear', []);
  await assertApplied([]);
  setBlockedDomainsAppliedAt(null);

  return getSystemBlockStatus();
}
