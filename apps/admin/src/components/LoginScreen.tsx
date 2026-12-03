import { KeyRound, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { KiteMark } from './KiteMark';
import { Button, inputClass } from './ui';

interface LoginScreenProps {
  configured: boolean;
  busy: boolean;
  error: string | null;
  onLogin: (pin: string) => void;
}

export function LoginScreen({
  configured,
  busy,
  error,
  onLogin,
}: LoginScreenProps) {
  const [pin, setPin] = useState('');
  const ready = configured && pin.length === 4 && !busy;
  const isLocalhost =
    typeof window !== 'undefined' &&
    ['localhost', '127.0.0.1', '::1', '[::1]'].includes(
      window.location.hostname,
    );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (ready) {
      onLogin(pin);
    }
  };

  return (
    <div className="grid min-h-screen place-items-center px-4 py-8">
      <div className="w-full max-w-sm">
        <div className="mb-4 flex items-center justify-center gap-3">
          <KiteMark className="h-11 w-11" />
          <div>
            <p className="text-xs font-bold text-ink-soft">Kite Admin</p>
            <h1 className="text-2xl leading-none font-black tracking-tight">
              Panel de adultos
            </h1>
          </div>
        </div>

        <form
          className="rounded-2xl border-2 border-ink bg-paper p-5 shadow-kite-sm sm:p-6"
          onSubmit={submit}
        >
          <span className="grid h-10 w-10 place-items-center rounded-xl border-2 border-ink bg-marigold shadow-kite-sm">
            <KeyRound className="h-5 w-5" />
          </span>

          <h2 className="mt-3 text-xl font-black tracking-tight">
            Introduce el PIN
          </h2>
          <p className="mt-1 text-sm font-semibold text-ink-soft">
            El PIN de 4 dígitos protege el perfil, las aplicaciones y los
            archivos que se envían a los dispositivos.
          </p>

          <label className="mt-4 flex flex-col gap-1 text-sm font-extrabold">
            PIN de administración
            <input
              aria-describedby={error ? 'login-error' : undefined}
              aria-invalid={error ? true : undefined}
              autoComplete="one-time-code"
              autoFocus
              className={`${inputClass} text-center font-mono text-xl tracking-[0.6em]`}
              disabled={!configured || busy}
              inputMode="numeric"
              maxLength={4}
              onChange={(event) => {
                setPin(event.target.value.replace(/\D/gu, '').slice(0, 4));
              }}
              pattern="\d{4}"
              placeholder="••••"
              type="password"
              value={pin}
            />
          </label>

          {!configured ? (
            <p
              className="mt-3 rounded-xl border-2 border-coral/60 bg-coral/10 p-3 text-sm font-bold text-coral"
              role="alert"
            >
              La autenticación no está configurada. Define el secreto{' '}
              <code className="font-black">ADMIN_PIN</code> en el Worker para
              poder entrar.
            </p>
          ) : error ? (
            <p
              className="mt-3 text-sm font-bold text-coral"
              id="login-error"
              role="alert"
            >
              {error}
            </p>
          ) : (
            <p className="mt-3 text-xs font-semibold text-ink-soft">
              {isLocalhost
                ? 'En desarrollo local el PIN por defecto es 1234. Cámbialo antes de publicar el panel.'
                : 'Pide el PIN a la persona que administra el panel.'}
            </p>
          )}

          <Button className="mt-4 w-full" disabled={!ready} type="submit">
            {busy ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <KeyRound className="h-4 w-4" />
            )}
            {busy ? 'Comprobando…' : 'Entrar'}
          </Button>
        </form>
      </div>
    </div>
  );
}
