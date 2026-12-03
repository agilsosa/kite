import {
  File,
  LoaderCircle,
  RefreshCw,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { fileDownloadPath, MAX_FILE_BYTES } from '../../shared/files';
import type { SyncedFile } from '../../shared/files';
import { ApiError, deleteFile, fetchFiles, uploadFile } from '../api';
import { formatTimestamp } from '../format';
import { Button, SectionCard } from './ui';

interface FilesSectionProps {
  onUnauthorized: () => void;
}

type PickerIntent = { kind: 'new' } | { kind: 'replace'; path: string };

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FilesSection({ onUnauthorized }: FilesSectionProps) {
  const [files, setFiles] = useState<SyncedFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const intentRef = useRef<PickerIntent>({ kind: 'new' });

  const load = async () => {
    setLoading(true);
    setError(null);

    try {
      setFiles(await fetchFiles());
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        onUnauthorized();
        return;
      }

      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : 'No se pudieron cargar los archivos.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // The session gate remounts this section, so loading once is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openPicker = (intent: PickerIntent) => {
    intentRef.current = intent;
    setNotice(null);
    setError(null);

    if (inputRef.current) {
      inputRef.current.value = '';
      inputRef.current.click();
    }
  };

  const handlePicked = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) {
      return;
    }

    const picked = [...fileList].filter((file) => file.size > 0);

    if (picked.length === 0) {
      setError('El archivo está vacío.');
      return;
    }

    const oversized = picked.find((file) => file.size > MAX_FILE_BYTES);

    if (oversized) {
      setError(
        `${oversized.name} supera el límite de ${MAX_FILE_BYTES / (1024 * 1024)} MiB.`,
      );
      return;
    }

    const intent = intentRef.current;

    if (intent.kind === 'replace' && picked.length > 1) {
      setError('Elige un solo archivo para reemplazar.');
      return;
    }

    setBusy(intent.kind === 'replace' ? intent.path : 'upload');
    setError(null);
    setNotice(null);

    try {
      if (intent.kind === 'replace') {
        await uploadFile(picked[0], intent.path);
        setNotice(`Se reemplazó ${intent.path}.`);
      } else {
        for (const file of picked) {
          await uploadFile(file);
        }

        setNotice(
          picked.length === 1
            ? `Se subió ${picked[0].name}.`
            : `Se subieron ${picked.length} archivos.`,
        );
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        onUnauthorized();
        return;
      }

      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : 'No se pudieron subir los archivos.',
      );
    } finally {
      setBusy(null);
    }

    // A multi-file upload can fail halfway; show what actually reached R2.
    try {
      setFiles(await fetchFiles());
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        onUnauthorized();
      }
    }
  };

  const remove = async (file: SyncedFile) => {
    if (!window.confirm(`¿Borrar "${file.path}" de todos los dispositivos?`)) {
      return;
    }

    setBusy(file.path);
    setError(null);
    setNotice(null);

    try {
      await deleteFile(file.path);
      setFiles((current) =>
        current.filter((entry) => entry.path !== file.path),
      );
      setNotice(`Se borró ${file.path}.`);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        onUnauthorized();
        return;
      }

      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : 'No se pudo borrar el archivo.',
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <SectionCard
      action={
        <div className="flex gap-2">
          <Button
            aria-label="Actualizar la lista de archivos"
            disabled={loading || busy !== null}
            onClick={() => void load()}
            size="icon"
            variant="secondary"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`.trim()}
            />
          </Button>
          <Button
            disabled={busy !== null}
            onClick={() => openPicker({ kind: 'new' })}
          >
            <UploadCloud className="h-4 w-4" />
            Subir
          </Button>
        </div>
      }
      description="Los archivos se copian a la carpeta Documentos/Kite de cada dispositivo. Volver a subir un archivo con el mismo nombre lo actualiza, y borrarlo aquí lo elimina también en los dispositivos."
      icon={<UploadCloud className="h-5 w-5" />}
      title="Archivos compartidos"
    >
      <input
        className="hidden"
        multiple
        onChange={(event) => void handlePicked(event.target.files)}
        ref={inputRef}
        type="file"
      />

      {error ? (
        <p
          className="mb-3 rounded-xl border-2 border-coral/50 bg-coral/10 p-2.5 text-xs font-bold text-coral"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      {notice ? (
        <p
          className="mb-3 rounded-xl border-2 border-leaf/50 bg-leaf/10 p-2.5 text-xs font-bold text-leaf"
          role="status"
        >
          {notice}
        </p>
      ) : null}

      {loading ? (
        <div className="flex items-center gap-2.5 rounded-2xl border-2 border-dashed border-ink/20 p-3 text-sm font-bold text-ink-soft">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          Cargando archivos…
        </div>
      ) : files.length === 0 ? (
        <p className="rounded-2xl border-2 border-dashed border-ink/20 p-3 text-xs font-semibold text-ink-soft">
          Todavía no hay archivos publicados. Los dispositivos verán la carpeta
          vacía en la próxima sincronización.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {files.map((file) => (
            <li
              className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-ink/15 bg-white/40 px-2.5 py-2"
              key={file.path}
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border-2 border-ink/20 bg-white">
                <File className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <a
                  className="block truncate text-sm font-black underline-offset-4 hover:underline"
                  href={fileDownloadPath(file.path)}
                  rel="noreferrer"
                  target="_blank"
                >
                  {file.path}
                </a>
                <span className="block text-xs font-semibold text-ink-soft">
                  {formatSize(file.size)} · {formatTimestamp(file.uploadedAt)}
                </span>
              </span>
              <span className="flex shrink-0 gap-1.5">
                <Button
                  aria-label={`Reemplazar ${file.path}`}
                  disabled={busy !== null}
                  onClick={() =>
                    openPicker({ kind: 'replace', path: file.path })
                  }
                  size="icon"
                  variant="secondary"
                >
                  {busy === file.path ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4" />
                  )}
                </Button>
                <Button
                  aria-label={`Borrar ${file.path}`}
                  disabled={busy !== null}
                  onClick={() => void remove(file)}
                  size="icon"
                  variant="danger"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
