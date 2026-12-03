import { Ban, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { SystemBlockStatus } from '../../../shared/types';
import { errorMessage } from '../../lib/format';
import { Button } from '../Button';
import { RefreshIcon } from '../icons';

function formatDate(timestamp: number | null): string {
  if (timestamp === null) {
    return 'Nunca';
  }

  return new Intl.DateTimeFormat('es', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp));
}

export function DomainBlockingSettings() {
  const [status, setStatus] = useState<SystemBlockStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'apply' | 'clear' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      setStatus(await window.api.systemBlock.status());
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: 'apply' | 'clear') => {
    setBusy(action);
    setError(null);
    setDone(null);

    try {
      const next =
        action === 'apply'
          ? await window.api.systemBlock.apply()
          : await window.api.systemBlock.clear();

      setStatus(next);
      setDone(
        action === 'apply'
          ? 'Bloqueo aplicado en el sistema operativo.'
          : 'Bloqueo retirado del sistema operativo.',
      );
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  };

  const supported = status?.supported ?? false;
  const pending = status?.pending ?? false;
  const desiredCount = status?.desiredDomains.length ?? 0;
  const appliedCount = status?.appliedDomains.length ?? 0;

  return (
    <div className="rounded-2xl border-2 border-ink/15 bg-white/40 p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border-2 border-ink bg-coral/20">
            <Ban className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h3 className="text-lg font-extrabold">
              Bloqueo de dominios en el sistema
            </h3>
            <p className="mt-1 max-w-xl text-sm font-semibold text-ink-soft">
              Bloquea en todo el equipo los dominios publicados desde el panel
              de adultos. Se escribe una lista administrada en el archivo de
              hosts del sistema; no afecta a otros programas ni a la lista de
              sitios permitidos de Kite.
            </p>
          </div>
        </div>
        {status && supported ? (
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 border-ink px-3 py-1 text-xs font-black ${
              pending ? 'bg-marigold' : 'bg-leaf text-paper'
            }`}
          >
            {pending ? 'Cambios pendientes' : 'Al día'}
          </span>
        ) : null}
      </div>

      {loading ? (
        <p className="mt-4 font-bold text-ink-soft" role="status">
          Comprobando el bloqueo del sistema…
        </p>
      ) : status ? (
        <>
          {!supported ? (
            <div className="mt-4 rounded-xl border-2 border-coral bg-coral/10 p-3 text-sm font-semibold">
              <p className="font-black text-coral">
                Este equipo no puede aplicar el bloqueo todavía.
              </p>
              <p className="mt-1 text-ink-soft">{status.detail}</p>
            </div>
          ) : null}

          <dl className="mt-4 grid gap-2 text-sm font-semibold sm:grid-cols-3">
            <div>
              <dt className="text-ink-soft">Dominios publicados</dt>
              <dd className="font-black">{desiredCount}</dd>
            </div>
            <div>
              <dt className="text-ink-soft">Aplicados en el equipo</dt>
              <dd className="font-black">{appliedCount}</dd>
            </div>
            <div>
              <dt className="text-ink-soft">Última aplicación</dt>
              <dd className="font-black">{formatDate(status.appliedAt)}</dd>
            </div>
          </dl>

          {pending ? (
            <p className="mt-3 rounded-xl border-2 border-marigold bg-marigold/20 p-3 text-sm font-semibold">
              La lista publicada no coincide con la del sistema. Pulsa{' '}
              <span className="font-black">Aplicar bloqueo del sistema</span> y
              autoriza el cambio con la contraseña de administrador del equipo.
            </p>
          ) : null}

          {desiredCount > 0 ? (
            <ul className="mt-4 flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-1 text-sm font-semibold">
              {status.desiredDomains.map((domain) => (
                <li
                  className="flex items-center gap-2 rounded-xl border-2 border-ink/10 bg-white/60 px-3 py-2"
                  key={domain}
                >
                  <ShieldCheck className="h-4 w-4 shrink-0 text-leaf" />
                  <span className="break-all">{domain}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 rounded-xl border-2 border-dashed border-ink/25 p-3 text-sm font-semibold text-ink-soft">
              El panel remoto no ha publicado dominios bloqueados.
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              disabled={
                !supported || busy !== null || desiredCount === 0 || !pending
              }
              onClick={() => void run('apply')}
            >
              {busy === 'apply' ? 'Aplicando…' : 'Aplicar bloqueo del sistema'}
            </Button>
            <Button
              disabled={!supported || busy !== null || appliedCount === 0}
              onClick={() => void run('clear')}
              variant="secondary"
            >
              {busy === 'clear' ? 'Retirando…' : 'Quitar bloqueo'}
            </Button>
            <Button
              disabled={loading || busy !== null}
              onClick={() => void load()}
              variant="ghost"
            >
              <RefreshIcon className="h-4 w-4" />
              Actualizar estado
            </Button>
          </div>

          <p className="mt-3 text-xs font-semibold text-ink-soft">
            El sistema pedirá la contraseña de administrador del equipo (polkit
            o UAC). Kite no guarda esa contraseña. Las entradas son nombres
            exactos: un dominio no bloquea sus subdominios automáticamente.
          </p>
        </>
      ) : null}

      {done ? (
        <p className="mt-3 font-bold text-leaf" role="status">
          {done}
        </p>
      ) : null}
      {error ? (
        <p className="mt-3 font-bold text-coral" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
