import {
  AlertTriangle,
  CircleCheck,
  LoaderCircle,
  LogOut,
  RefreshCw,
  Save,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  fetchProfile,
  fetchSession,
  login,
  logout,
  saveProfile,
} from './api';
import { AppsSection } from './components/AppsSection';
import { BlockedDomainsSection } from './components/BlockedDomainsSection';
import { FeaturesSection } from './components/FeaturesSection';
import { FilesSection } from './components/FilesSection';
import { KiteMark } from './components/KiteMark';
import { LoginScreen } from './components/LoginScreen';
import { ProfileSection } from './components/ProfileSection';
import { PublishPanel } from './components/PublishPanel';
import { Button, TabPanel, Tabs } from './components/ui';
import { WebsitesSection } from './components/WebsitesSection';
import { buildPreview, editorFromDocument, editorToDraft } from './editor';
import type { EditorState } from './editor';
import { validateProfileDraft } from '../shared/profile';
import type { ProfileDocument } from '../shared/profile';

function describeError(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

const ADMIN_TABS = [
  { id: 'profile', label: 'Perfil' },
  { id: 'web', label: 'Web' },
  { id: 'apps', label: 'Apps' },
  { id: 'files', label: 'Archivos' },
  { id: 'advanced', label: 'Avanzado' },
  { id: 'publish', label: 'Publicación' },
] as const;

type AdminTab = (typeof ADMIN_TABS)[number]['id'];

export default function App() {
  const [auth, setAuth] = useState<'checking' | 'locked' | 'unlocked'>(
    'checking',
  );
  const [authConfigured, setAuthConfigured] = useState(true);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [saved, setSaved] = useState<ProfileDocument | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<AdminTab>('profile');

  const expireSession = useCallback(() => {
    setAuth('locked');
    setLoginError('La sesión caducó. Vuelve a introducir el PIN.');
  }, []);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setLoadError(null);

    try {
      const { profile } = await fetchProfile();

      setSaved(profile);
      setEditor(editorFromDocument(profile));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        expireSession();
        return;
      }

      setLoadError(
        describeError(cause, 'No se pudo cargar el perfil publicado.'),
      );
    } finally {
      setLoading(false);
    }
  }, [expireSession]);

  useEffect(() => {
    let cancelled = false;

    fetchSession()
      .then((session) => {
        if (cancelled) {
          return;
        }

        setAuthConfigured(session.configured);

        if (session.authenticated) {
          setAuth('unlocked');
          void loadProfile();
        } else {
          setAuth('locked');
          setLoading(false);
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setAuth('locked');
          setLoading(false);
          setLoginError(
            describeError(cause, 'No se pudo comprobar la sesión.'),
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [loadProfile]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [tab]);

  const handleLogin = async (pin: string) => {
    setLoginBusy(true);
    setLoginError(null);

    try {
      const session = await login(pin);

      setAuthConfigured(session.configured);
      setAuth('unlocked');
      await loadProfile();
    } catch (cause) {
      setLoginError(describeError(cause, 'No se pudo iniciar sesión.'));
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
    } catch {
      // The cookie is cleared server-side; a network failure can still lock
      // the UI locally.
    }

    setAuth('locked');
    setSaved(null);
    setEditor(null);
    setLoading(false);
    setLoadError(null);
    setSaveError(null);
    setNotice(null);
    setLoginError(null);
  };

  const baseline = useMemo(() => editorFromDocument(saved), [saved]);

  const dirty = useMemo(
    () =>
      editor !== null && JSON.stringify(editor) !== JSON.stringify(baseline),
    [editor, baseline],
  );

  const preview = useMemo(
    () =>
      editor ? buildPreview(editor, saved?.revision ?? 'pendiente') : null,
    [editor, saved?.revision],
  );

  const syncUrl = useMemo(
    () => new URL('/api/sync', window.location.origin).toString(),
    [],
  );

  const updateEditor = (patch: Partial<EditorState>) => {
    setEditor((current) => (current ? { ...current, ...patch } : current));
    setSaveError(null);
    setNotice(null);
  };

  const handleSave = async () => {
    if (!editor || saving) {
      return;
    }

    setSaving(true);
    setSaveError(null);
    setNotice(null);

    try {
      const profile = await saveProfile(
        validateProfileDraft(editorToDraft(editor)),
      );

      setSaved(profile);
      setEditor(editorFromDocument(profile));
      setNotice(
        'Perfil publicado. Los dispositivos lo aplicarán en la próxima sincronización.',
      );
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        expireSession();
        return;
      }

      setSaveError(describeError(cause, 'No se pudo guardar el perfil.'));
    } finally {
      setSaving(false);
    }
  };

  if (auth === 'checking') {
    return (
      <div className="grid min-h-screen place-items-center px-4">
        <div className="flex items-center gap-2.5 rounded-2xl border-2 border-ink bg-paper px-4 py-3 shadow-kite-sm">
          <LoaderCircle className="h-5 w-5 animate-spin" />
          <p className="font-black">Comprobando la sesión…</p>
        </div>
      </div>
    );
  }

  if (auth === 'locked') {
    return (
      <LoginScreen
        busy={loginBusy}
        configured={authConfigured}
        error={loginError}
        onLogin={(pin) => void handleLogin(pin)}
      />
    );
  }

  const status = loading
    ? {
        label: 'Cargando…',
        className: 'bg-sky',
        icon: <LoaderCircle className="h-3.5 w-3.5 animate-spin" />,
      }
    : saving
      ? {
          label: 'Guardando…',
          className: 'bg-marigold',
          icon: <LoaderCircle className="h-3.5 w-3.5 animate-spin" />,
        }
      : loadError || saveError
        ? {
            label: 'Error',
            className: 'bg-coral text-white',
            icon: <AlertTriangle className="h-3.5 w-3.5" />,
          }
        : dirty
          ? {
              label: 'Cambios sin guardar',
              className: 'bg-marigold',
              icon: <AlertTriangle className="h-3.5 w-3.5" />,
            }
          : saved
            ? {
                label: 'Perfil publicado',
                className: 'bg-leaf text-paper',
                icon: <CircleCheck className="h-3.5 w-3.5" />,
              }
            : {
                label: 'Sin publicar',
                className: 'bg-sky',
                icon: <AlertTriangle className="h-3.5 w-3.5" />,
              };

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b-2 border-ink bg-paper/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <KiteMark className="h-9 w-9 shrink-0" />
            <div className="min-w-0">
              <h1 className="truncate text-lg leading-tight font-black tracking-tight sm:text-xl">
                Perfil<span className="hidden sm:inline"> del dispositivo</span>
              </h1>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <p className="text-xs font-bold text-ink-soft">Kite Admin</p>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border-2 border-ink px-2 py-0.5 text-[0.65rem] font-black ${status.className}`}
                >
                  {status.icon}
                  {status.label}
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button disabled={!dirty || saving || loading} onClick={handleSave}>
              <Save className="h-4 w-4" />
              {saving ? (
                'Guardando…'
              ) : (
                <>
                  <span className="sm:hidden">Guardar</span>
                  <span className="hidden sm:inline">Guardar y publicar</span>
                </>
              )}
            </Button>
            <Button
              aria-label="Cerrar la sesión de administración"
              onClick={() => void handleLogout()}
              variant="ghost"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Salir</span>
            </Button>
          </div>
        </div>

        <div className="mx-auto max-w-5xl px-3 pb-2 sm:px-5">
          <Tabs
            items={ADMIN_TABS}
            onChange={(id) => setTab(id as AdminTab)}
            value={tab}
          />
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl px-3 py-4 sm:px-5 sm:py-5">
        {loading ? (
          <div className="grid min-h-[40vh] place-items-center">
            <div className="flex items-center gap-2.5 rounded-2xl border-2 border-ink bg-paper px-4 py-3 shadow-kite-sm">
              <LoaderCircle className="h-5 w-5 animate-spin" />
              <p className="font-black">Cargando el perfil…</p>
            </div>
          </div>
        ) : loadError ? (
          <div className="mx-auto max-w-xl rounded-2xl border-2 border-ink bg-paper p-5 shadow-kite-sm">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-coral" />
              <div>
                <h2 className="text-lg font-black">No se pudo cargar</h2>
                <p className="mt-1 text-sm font-semibold text-ink-soft">
                  {loadError}
                </p>
              </div>
            </div>
            <Button
              className="mt-4"
              onClick={() => window.location.reload()}
              variant="secondary"
            >
              <RefreshCw className="h-4 w-4" />
              Reintentar
            </Button>
          </div>
        ) : editor ? (
          <>
            {saveError ? (
              <div
                className="mb-3 flex items-start gap-2.5 rounded-xl border-2 border-ink bg-coral p-3 text-sm text-white shadow-kite-sm"
                role="alert"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <p className="font-bold">
                  No se pudo guardar el perfil: {saveError}
                </p>
              </div>
            ) : null}

            {notice ? (
              <div
                className="mb-3 flex items-start gap-2.5 rounded-xl border-2 border-ink bg-leaf p-3 text-sm text-paper shadow-kite-sm"
                role="status"
              >
                <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" />
                <p className="font-bold">{notice}</p>
              </div>
            ) : null}

            <TabPanel active={tab === 'profile'} id="profile">
              <ProfileSection
                childName={editor.childName}
                onChange={updateEditor}
                revision={saved?.revision ?? null}
                updatedAt={saved?.updatedAt ?? null}
                volumeCap={editor.volumeCap}
              />
            </TabPanel>

            <TabPanel active={tab === 'web'} id="web">
              <div className="flex flex-col gap-4">
                <WebsitesSection
                  onChange={(allowedOrigins) =>
                    updateEditor({ allowedOrigins })
                  }
                  origins={editor.allowedOrigins}
                />

                <BlockedDomainsSection
                  domains={editor.blockedDomains}
                  onChange={(blockedDomains) =>
                    updateEditor({ blockedDomains })
                  }
                />
              </div>
            </TabPanel>

            <TabPanel active={tab === 'apps'} id="apps">
              <AppsSection
                apps={editor.allowedApps}
                onChange={(allowedApps) => updateEditor({ allowedApps })}
              />
            </TabPanel>

            <TabPanel active={tab === 'files'} id="files">
              <FilesSection onUnauthorized={expireSession} />
            </TabPanel>

            <TabPanel active={tab === 'advanced'} id="advanced">
              <FeaturesSection
                onChange={(featuresText) => updateEditor({ featuresText })}
                text={editor.featuresText}
              />
            </TabPanel>

            <TabPanel active={tab === 'publish'} id="publish">
              <PublishPanel
                dirty={dirty}
                preview={preview}
                saved={saved}
                syncUrl={syncUrl}
              />
            </TabPanel>
          </>
        ) : null}
      </main>

      <footer className="mx-auto w-full max-w-5xl px-3 pb-6 sm:px-5">
        <p className="rounded-xl border-2 border-dashed border-ink/20 bg-white/40 p-3 text-xs font-semibold text-ink-soft">
          El panel está protegido por un PIN de administración. La URL de
          sincronización y la lista de archivos son públicas para que Kite pueda
          actualizarse sin credenciales; no publiques archivos con datos
          privados.
        </p>
      </footer>
    </div>
  );
}
