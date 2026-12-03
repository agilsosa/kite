import { Ban, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  MAX_BLOCKED_DOMAINS,
  normalizeBlockedDomain,
  RECOMMENDED_BLOCKED_DOMAINS,
} from '../../shared/profile';
import { Button, CountBadge, inputClass, SectionCard } from './ui';

interface BlockedDomainsSectionProps {
  domains: string[];
  onChange: (domains: string[]) => void;
}

export function BlockedDomainsSection({
  domains,
  onChange,
}: BlockedDomainsSectionProps) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const addDomain = () => {
    try {
      const domain = normalizeBlockedDomain(value);

      if (domains.includes(domain)) {
        setError('Ese dominio ya está en la lista.');
        return;
      }

      if (domains.length >= MAX_BLOCKED_DOMAINS) {
        setError(
          `No puedes bloquear más de ${MAX_BLOCKED_DOMAINS} dominios en un equipo.`,
        );
        return;
      }

      onChange([...domains, domain]);
      setValue('');
      setError(null);
      setNotice(null);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'No se pudo añadir el dominio.',
      );
    }
  };

  const addRecommended = () => {
    const missing = RECOMMENDED_BLOCKED_DOMAINS.filter(
      (domain) => !domains.includes(domain),
    );

    if (missing.length === 0) {
      setNotice('La lista recomendada ya está incluida.');
      setError(null);
      return;
    }

    const room = MAX_BLOCKED_DOMAINS - domains.length;

    if (missing.length > room) {
      setError(
        `La lista recomendada no cabe entera: solo quedan ${room} espacios de ${MAX_BLOCKED_DOMAINS}.`,
      );
      return;
    }

    onChange([...domains, ...missing]);
    setError(null);
    setNotice(
      `Se añadieron ${missing.length} dominios recomendados. Repasa la lista antes de publicar.`,
    );
  };

  return (
    <SectionCard
      action={
        <CountBadge>
          {domains.length}/{MAX_BLOCKED_DOMAINS}
        </CountBadge>
      }
      description="Kite puede pedir al sistema operativo que bloquee estos dominios en todo el equipo, no solo dentro de Kite. Las entradas son nombres exactos: para bloquear subdominios hay que añadirlos también."
      icon={<Ban className="h-5 w-5" />}
      title="Dominios bloqueados en el sistema"
    >
      <div className="rounded-2xl border-2 border-marigold bg-marigold/20 p-3 text-xs font-semibold">
        Un dominio como <span className="font-black">roblox.com</span> no
        bloquea automáticamente{' '}
        <span className="font-black">www.roblox.com</span>. Añade cada nombre
        que quieras bloquear. El bloqueo se aplica en el equipo con una
        contraseña de administrador desde los ajustes de adultos de Kite.
      </div>

      <ul className="mt-3 flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
        {domains.length === 0 ? (
          <li className="rounded-2xl border-2 border-dashed border-ink/25 p-4 text-sm font-semibold text-ink-soft">
            Aún no hay dominios bloqueados. Añade uno abajo o usa la lista
            recomendada.
          </li>
        ) : (
          domains.map((domain, index) => (
            <li
              className="flex items-center gap-3 rounded-xl border-2 border-ink/15 bg-white/50 p-2.5"
              key={domain}
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border-2 border-ink/20 bg-coral/20 text-xs font-black">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 break-all font-bold">
                {domain}
              </span>
              <Button
                aria-label={`Quitar ${domain}`}
                onClick={() =>
                  onChange(domains.filter((entry) => entry !== domain))
                }
                size="icon"
                variant="ghost"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))
        )}
      </ul>

      <form
        className="mt-3 flex flex-col gap-2 sm:flex-row"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          addDomain();
        }}
      >
        <input
          aria-label="Nuevo dominio bloqueado"
          className={inputClass}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
            setNotice(null);
          }}
          placeholder="www.roblox.com"
          type="text"
          value={value}
        />
        <Button type="submit" variant="secondary">
          <Plus className="h-4 w-4" />
          Añadir dominio
        </Button>
      </form>

      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button onClick={addRecommended} variant="ghost">
          <Sparkles className="h-4 w-4" />
          Añadir lista recomendada
        </Button>
        <span className="text-xs font-semibold text-ink-soft">
          Roblox, YouTube, redes sociales, portales de minijuegos y Minecraft.
        </span>
      </div>

      {error ? (
        <p className="mt-2 text-xs font-bold text-coral" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="mt-2 text-xs font-bold text-leaf" role="status">
          {notice}
        </p>
      ) : null}
    </SectionCard>
  );
}
