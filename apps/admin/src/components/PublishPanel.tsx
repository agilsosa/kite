import {
  Check,
  CircleAlert,
  Copy,
  ExternalLink,
  FileJson,
  UploadCloud,
} from 'lucide-react';
import { useState } from 'react';
import type { ProfileDocument, SyncPayload } from '../../shared/profile';
import { formatTimestamp } from '../format';
import { Button, inputClass, SectionCard } from './ui';

interface PublishPanelProps {
  saved: ProfileDocument | null;
  preview: SyncPayload | null;
  syncUrl: string;
  dirty: boolean;
}

export function PublishPanel({
  saved,
  preview,
  syncUrl,
  dirty,
}: PublishPanelProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>(
    'idle',
  );

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(syncUrl);
      setCopyState('copied');
    } catch {
      setCopyState('error');
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <SectionCard
        description="La URL que los dispositivos leen al pulsar «Actualizar desde el servidor»."
        icon={<UploadCloud className="h-5 w-5" />}
        title="Publicación"
      >
        <dl className="grid gap-2">
          <div className="flex items-center justify-between gap-3 rounded-xl border-2 border-ink/15 bg-white/40 px-3 py-2">
            <dt className="text-xs font-extrabold">Estado</dt>
            <dd>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border-2 border-ink px-2.5 py-0.5 text-[0.7rem] font-black ${
                  saved ? 'bg-leaf text-paper' : 'bg-sky'
                }`}
              >
                {saved ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <CircleAlert className="h-3 w-3" />
                )}
                {saved ? 'Publicado' : 'Sin publicar'}
              </span>
            </dd>
          </div>

          <div className="rounded-xl border-2 border-ink/15 bg-white/40 px-3 py-2">
            <dt className="text-xs font-extrabold">Formato</dt>
            <dd className="mt-0.5 font-mono text-xs font-semibold text-ink-soft">
              schemaVersion 1
            </dd>
          </div>

          <div className="rounded-xl border-2 border-ink/15 bg-white/40 px-3 py-2">
            <dt className="text-xs font-extrabold">Revisión</dt>
            <dd className="mt-0.5 truncate font-mono text-xs font-semibold text-ink-soft">
              {saved?.revision ?? 'Se genera al publicar'}
            </dd>
          </div>

          <div className="rounded-xl border-2 border-ink/15 bg-white/40 px-3 py-2">
            <dt className="text-xs font-extrabold">Última publicación</dt>
            <dd className="mt-0.5 text-xs font-semibold text-ink-soft">
              {formatTimestamp(saved?.updatedAt ?? null)}
            </dd>
          </div>
        </dl>

        <div className="mt-3">
          <p className="text-xs font-extrabold">URL de sincronización</p>
          <div className="mt-1.5 flex items-center gap-2">
            <input
              aria-label="URL de sincronización"
              className={`${inputClass} font-mono text-xs`}
              readOnly
              value={syncUrl}
            />
            <Button
              aria-label="Copiar la URL de sincronización"
              onClick={copyUrl}
              size="icon"
              variant="secondary"
            >
              {copyState === 'copied' ? (
                <Check className="h-4 w-4" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </Button>
          </div>
          {copyState === 'copied' ? (
            <p className="mt-1.5 text-xs font-bold text-leaf">
              Copiada al portapapeles.
            </p>
          ) : copyState === 'error' ? (
            <p className="mt-1.5 text-xs font-bold text-coral">
              No se pudo copiar. Selecciona la URL manualmente.
            </p>
          ) : null}
          {saved ? (
            <a
              className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-ink-soft underline underline-offset-4 hover:text-ink"
              href={syncUrl}
              rel="noreferrer"
              target="_blank"
            >
              Abrir el JSON publicado
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : null}
        </div>

        {dirty ? (
          <p className="mt-3 text-xs font-semibold text-ink-soft">
            Hay cambios sin publicar. Los dispositivos seguirán viendo la
            revisión anterior hasta que guardes.
          </p>
        ) : null}
      </SectionCard>

      <SectionCard
        description="Lo que recibirá Kite en la próxima sincronización."
        icon={<FileJson className="h-5 w-5" />}
        title="Vista previa del JSON"
      >
        {preview ? (
          <pre className="max-h-72 overflow-auto rounded-xl border-2 border-ink/20 bg-ink p-3 text-[0.7rem] leading-relaxed text-paper">
            <code>{JSON.stringify(preview, null, 2)}</code>
          </pre>
        ) : (
          <p className="rounded-xl border-2 border-dashed border-coral/50 bg-coral/10 p-3 text-sm font-bold text-coral">
            Completa los campos obligatorios para ver la vista previa.
          </p>
        )}

        <p className="mt-3 text-xs font-semibold text-ink-soft">
          {dirty && preview
            ? 'La revisión mostrada es la última publicada; se regenerará al guardar. '
            : ''}
          El PIN de adultos se mantiene en cada dispositivo. Cada guardado
          genera una revisión nueva.
        </p>
      </SectionCard>
    </div>
  );
}
