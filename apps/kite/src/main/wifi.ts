import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import wifi from 'node-wifi';
import type { WifiNetwork, WifiStatus } from '../shared/types';

const execFileAsync = promisify(execFile);
const NMCLI_TIMEOUT_MS = 30_000;
const NMCLI_MAX_BUFFER = 1024 * 1024;

let initialized = false;

function ensureInitialized() {
  if (!initialized) {
    wifi.init({ iface: null });
    initialized = true;
  }
}

class NmcliError extends Error {
  readonly detail: string;
  readonly timedOut: boolean;

  constructor(detail: string, timedOut: boolean) {
    super(detail);
    this.name = 'NmcliError';
    this.detail = detail;
    this.timedOut = timedOut;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

function toNmcliError(cause: unknown): NmcliError {
  const record = asRecord(cause);
  const stderr = typeof record.stderr === 'string' ? record.stderr : '';
  const stdout = typeof record.stdout === 'string' ? record.stdout : '';
  const message = cause instanceof Error ? cause.message : '';
  const detail = (stderr || stdout || message).trim();
  const timedOut =
    record.killed === true ||
    /timed?\s*out|timeout/iu.test(detail) ||
    /timed?\s*out|timeout/iu.test(message);

  return new NmcliError(detail || 'nmcli no respondió', timedOut);
}

async function runNmcli(
  args: string[],
  timeout = NMCLI_TIMEOUT_MS,
): Promise<string> {
  try {
    const { stdout } = await execFileAsync('nmcli', args, {
      timeout,
      maxBuffer: NMCLI_MAX_BUFFER,
      encoding: 'utf8',
      env: {
        ...process.env,
        LANG: 'C.UTF-8',
        LC_ALL: 'C.UTF-8',
      },
    });

    return String(stdout);
  } catch (cause) {
    throw toNmcliError(cause);
  }
}

/**
 * `nmcli --terse` escapes `:` and `\` inside field values. Split on the
 * unescaped separators so SSIDs such as `Casa:5G` survive.
 */
function splitTerseLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let escaped = false;

  for (const character of line) {
    if (escaped) {
      current += character;
      escaped = false;
      continue;
    }

    if (character === '\\') {
      escaped = true;
      continue;
    }

    if (character === ':') {
      fields.push(current);
      current = '';
      continue;
    }

    current += character;
  }

  fields.push(current);

  return fields;
}

function terseLines(output: string): string[][] {
  return output
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .map(splitTerseLine);
}

function isActiveField(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  return value === '*' || value.toLowerCase() === 'yes';
}

function securityLabel(value: string | undefined): string {
  const security = value?.trim();

  if (!security || security === '--') {
    return 'Open';
  }

  return security;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function listLinuxNetworks(): Promise<WifiNetwork[]> {
  const output = await runNmcli([
    '--terse',
    '--fields',
    'IN-USE,SSID,SIGNAL,SECURITY',
    'device',
    'wifi',
    'list',
  ]);
  const bySsid = new Map<string, WifiNetwork>();

  for (const fields of terseLines(output)) {
    const ssid = (fields[1] ?? '').trim();

    if (!ssid || fields.length < 4) {
      continue;
    }

    const signalValue = Number.parseInt(fields[2] ?? '0', 10);
    const network: WifiNetwork = {
      ssid,
      signal: Number.isFinite(signalValue)
        ? Math.max(0, Math.min(100, signalValue))
        : 0,
      security: securityLabel(fields[3]),
      connected: isActiveField(fields[0]),
    };
    const existing = bySsid.get(ssid);

    if (!existing) {
      bySsid.set(ssid, network);
      continue;
    }

    bySsid.set(ssid, {
      ...existing,
      signal: Math.max(existing.signal, network.signal),
      connected: existing.connected || network.connected,
      security:
        existing.security === 'Open' ? network.security : existing.security,
    });
  }

  return [...bySsid.values()].sort(
    (a, b) => Number(b.connected) - Number(a.connected) || b.signal - a.signal,
  );
}

async function scanLinux(): Promise<WifiNetwork[]> {
  // A rescan is best effort: nmcli refuses a second scan while one is still
  // running, but cached results are still useful.
  await runNmcli(['radio', 'wifi', 'on'], 10_000).catch(() => undefined);
  await runNmcli(['device', 'wifi', 'rescan'], 15_000).catch(() => undefined);

  let networks = await listLinuxNetworks();

  if (networks.length === 0) {
    // NetworkManager can return an empty list while the first scan finishes.
    await delay(1500);
    networks = await listLinuxNetworks();
  }

  return networks;
}

async function deleteProfilesForSsid(ssid: string): Promise<void> {
  let output: string;

  try {
    output = await runNmcli([
      '--terse',
      '--fields',
      'UUID,TYPE',
      'connection',
      'show',
    ]);
  } catch {
    return;
  }

  for (const fields of terseLines(output)) {
    const uuid = fields[0]?.trim();
    const type = fields[1]?.trim();

    if (!uuid || type !== '802-11-wireless') {
      continue;
    }

    try {
      const details = await runNmcli([
        '--terse',
        '--fields',
        '802-11-wireless.ssid',
        'connection',
        'show',
        uuid,
      ]);
      const line = details
        .split('\n')
        .find((entry) => entry.startsWith('802-11-wireless.ssid:'));
      const profileSsid = line ? splitTerseLine(line)[1]?.trim() : undefined;

      if (profileSsid === ssid) {
        await runNmcli(['connection', 'delete', uuid]).catch(() => undefined);
      }
    } catch {
      // A profile can disappear between listing and reading it.
    }
  }
}

function connectErrorMessage(cause: unknown): string {
  if (cause instanceof NmcliError && cause.timedOut) {
    return 'La conexión Wi-Fi tardó demasiado. Comprueba la contraseña y vuelve a intentarlo.';
  }

  const detail =
    cause instanceof NmcliError
      ? cause.detail.toLowerCase()
      : cause instanceof Error
        ? cause.message.toLowerCase()
        : '';

  if (
    detail.includes('802-11-wireless-security') ||
    detail.includes('secrets were required') ||
    detail.includes('wrong password') ||
    detail.includes('password')
  ) {
    return 'La contraseña del Wi-Fi no es correcta. Vuelve a escribirla.';
  }

  if (
    detail.includes('no network with ssid') ||
    detail.includes('not found') ||
    detail.includes('no suitable')
  ) {
    return 'No se encontró esa red Wi-Fi. Acércate al router e inténtalo de nuevo.';
  }

  if (detail.includes('not authorized') || detail.includes('permission')) {
    return 'NetworkManager no permite cambiar el Wi-Fi. Revisa los permisos del equipo.';
  }

  if (detail.includes('already exists')) {
    return 'Ya existe un perfil guardado con errores. Kite lo ha limpiado; vuelve a intentarlo.';
  }

  return 'No se pudo conectar a esa red Wi-Fi. Comprueba la contraseña.';
}

async function connectLinux(ssid: string, password: string): Promise<void> {
  const status = await getWifiStatus();

  if (status.connected && status.ssid === ssid) {
    return;
  }

  // NetworkManager keeps a profile with the old password after a failed
  // attempt, which makes every later attempt fail too. Remove profiles for
  // this SSID before connecting so a fresh password always wins.
  await deleteProfilesForSsid(ssid);

  const args = ['--wait', '30', 'device', 'wifi', 'connect', ssid];

  if (password.length > 0) {
    args.push('password', password);
  }

  try {
    await runNmcli(args, 35_000);
  } catch (cause) {
    // Do not leave a broken profile behind after a wrong password.
    await deleteProfilesForSsid(ssid).catch(() => undefined);
    throw new Error(connectErrorMessage(cause));
  }
}

async function disconnectLinux(): Promise<void> {
  const output = await runNmcli([
    '--terse',
    '--fields',
    'DEVICE,TYPE',
    'device',
    'status',
  ]);
  const devices = terseLines(output)
    .filter((fields) => fields[1]?.trim() === 'wifi')
    .map((fields) => fields[0]?.trim())
    .filter((device): device is string => Boolean(device));

  for (const device of devices) {
    await runNmcli(['device', 'disconnect', device]).catch(() => undefined);
  }
}

async function getWifiStatusLinux(): Promise<WifiStatus> {
  // Read the active connection instead of scanning access points: status is
  // polled every few seconds and a scan can block for a long time.
  const output = await runNmcli(
    ['--terse', '--fields', 'NAME,UUID,TYPE', 'connection', 'show', '--active'],
    10_000,
  );

  for (const fields of terseLines(output)) {
    if (fields[2]?.trim() !== '802-11-wireless') {
      continue;
    }

    const name = fields[0]?.trim() ?? '';
    const uuid = fields[1]?.trim() ?? '';
    let ssid = name;

    if (uuid) {
      try {
        const details = await runNmcli(
          [
            '--terse',
            '--fields',
            '802-11-wireless.ssid',
            'connection',
            'show',
            uuid,
          ],
          10_000,
        );
        const line = details
          .split('\n')
          .find((entry) => entry.startsWith('802-11-wireless.ssid:'));
        const parsed = line ? splitTerseLine(line)[1]?.trim() : undefined;

        if (parsed) {
          ssid = parsed;
        }
      } catch {
        // A renamed profile is unusual; the profile name is a good fallback.
      }
    }

    return { connected: true, ssid: ssid || null };
  }

  return { connected: false, ssid: null };
}

function signalPercent(network: {
  signal_level?: number;
  quality?: number;
}): number {
  if (typeof network.quality === 'number' && Number.isFinite(network.quality)) {
    return Math.max(0, Math.min(100, Math.round(network.quality)));
  }

  if (
    typeof network.signal_level === 'number' &&
    Number.isFinite(network.signal_level)
  ) {
    // node-wifi reports dBm on Linux and macOS; convert it to a percentage.
    if (network.signal_level <= 0) {
      return Math.max(
        0,
        Math.min(100, Math.round(2 * (network.signal_level + 100))),
      );
    }

    return Math.max(0, Math.min(100, Math.round(network.signal_level)));
  }

  return 0;
}

function sanitizeNetwork(network: {
  ssid?: string;
  signal_level?: number;
  quality?: number;
  security?: string;
}): WifiNetwork | null {
  const ssid = typeof network.ssid === 'string' ? network.ssid.trim() : '';

  if (!ssid) {
    return null;
  }

  return {
    ssid,
    signal: signalPercent(network),
    security:
      typeof network.security === 'string' && network.security.length > 0
        ? network.security
        : 'Open',
    connected: false,
  };
}

async function scanOtherPlatforms(): Promise<WifiNetwork[]> {
  ensureInitialized();
  const [networks, connections] = await Promise.all([
    wifi.scan(),
    wifi.getCurrentConnections().catch(() => []),
  ]);
  const connectedSsids = new Set(
    connections.map((network) => network.ssid).filter(Boolean),
  );
  const seen = new Set<string>();

  return networks
    .map(sanitizeNetwork)
    .filter((network): network is WifiNetwork => network !== null)
    .filter((network) => {
      if (seen.has(network.ssid)) {
        return false;
      }

      seen.add(network.ssid);
      return true;
    })
    .map((network) => ({
      ...network,
      connected: connectedSsids.has(network.ssid),
    }))
    .sort(
      (a, b) =>
        Number(b.connected) - Number(a.connected) || b.signal - a.signal,
    );
}

function scanErrorMessage(cause: unknown): string {
  const detail =
    cause instanceof NmcliError
      ? cause.detail.toLowerCase()
      : cause instanceof Error
        ? cause.message.toLowerCase()
        : '';

  if (detail.includes('spawn nmcli') || detail.includes('enoent')) {
    return 'Kite no encuentra nmcli. Instala NetworkManager para gestionar el Wi-Fi.';
  }

  if (detail.includes('not running') || detail.includes('not available')) {
    return 'NetworkManager no está en ejecución. Inícialo para buscar redes Wi-Fi.';
  }

  return 'El escaneo de Wi-Fi no está disponible. Comprueba que NetworkManager esté en ejecución.';
}

export async function scanWifiNetworks(): Promise<WifiNetwork[]> {
  try {
    return process.platform === 'linux'
      ? await scanLinux()
      : await scanOtherPlatforms();
  } catch (cause) {
    throw new Error(scanErrorMessage(cause));
  }
}

export async function connectWifi(
  ssid: string,
  password: string,
): Promise<void> {
  if (
    typeof ssid !== 'string' ||
    ssid.trim().length === 0 ||
    ssid.length > 64
  ) {
    throw new Error('Elige una red Wi-Fi válida');
  }

  if (typeof password !== 'string' || password.length > 128) {
    throw new Error('La contraseña de Wi-Fi es demasiado larga');
  }

  if (process.platform === 'linux') {
    await connectLinux(ssid.trim(), password);
    return;
  }

  ensureInitialized();

  try {
    await wifi.connect({
      ssid: ssid.trim(),
      password,
    });
  } catch {
    throw new Error('No se pudo conectar a esa red Wi-Fi');
  }
}

export async function disconnectWifi(): Promise<void> {
  if (process.platform === 'linux') {
    try {
      await disconnectLinux();
    } catch {
      throw new Error('No se pudo desconectar del Wi-Fi');
    }

    return;
  }

  ensureInitialized();

  try {
    await wifi.disconnect();
  } catch {
    throw new Error('No se pudo desconectar del Wi-Fi');
  }
}

export async function getWifiStatus(): Promise<WifiStatus> {
  if (process.platform === 'linux') {
    try {
      return await getWifiStatusLinux();
    } catch {
      return { connected: false, ssid: null };
    }
  }

  ensureInitialized();

  try {
    const connections = await wifi.getCurrentConnections();
    const ssid =
      connections
        .map((network) => network.ssid)
        .find(
          (value): value is string =>
            typeof value === 'string' && value.length > 0,
        ) ?? null;

    return { connected: ssid !== null, ssid };
  } catch {
    return { connected: false, ssid: null };
  }
}
