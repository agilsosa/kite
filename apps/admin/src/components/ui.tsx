import { useRef } from 'react';
import type { ButtonHTMLAttributes, KeyboardEvent, ReactNode } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
type ButtonSize = 'default' | 'icon';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'border-ink bg-ink text-paper shadow-kite-sm hover:bg-ink-soft active:translate-x-0.5 active:translate-y-0.5 active:shadow-none',
  secondary:
    'border-ink bg-paper text-ink shadow-kite-sm hover:bg-marigold/40 active:translate-x-0.5 active:translate-y-0.5 active:shadow-none',
  danger:
    'border-ink bg-coral text-white shadow-kite-sm hover:bg-[#c84520] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none',
  ghost:
    'border-transparent bg-transparent text-ink hover:bg-ink/10 active:translate-x-0.5 active:translate-y-0.5',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  default: 'min-h-10 px-3.5 py-2 text-sm',
  icon: 'h-10 w-10 p-0',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({
  variant = 'primary',
  size = 'default',
  className = '',
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 font-extrabold whitespace-nowrap transition disabled:cursor-not-allowed disabled:opacity-45 ${BUTTON_SIZES[size]} ${BUTTON_VARIANTS[variant]} ${className}`.trim()}
      type={type}
      {...props}
    />
  );
}

export const inputClass =
  'min-h-10 w-full rounded-lg border-2 border-ink/20 bg-white/70 px-3 text-sm font-semibold text-ink placeholder:text-ink-soft/55';

interface SectionCardProps {
  id?: string;
  title: string;
  description?: string;
  icon: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function SectionCard({
  id,
  title,
  description,
  icon,
  action,
  children,
  className = '',
}: SectionCardProps) {
  return (
    <section
      className={`rounded-2xl border-2 border-ink bg-paper/90 p-4 shadow-kite-sm sm:p-5 ${className}`.trim()}
      id={id}
    >
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border-2 border-ink bg-marigold shadow-kite-sm">
            {icon}
          </span>
          <div className="min-w-0">
            <h2 className="text-lg leading-tight font-black tracking-tight sm:text-xl">
              {title}
            </h2>
            {description ? (
              <p className="mt-0.5 max-w-2xl text-xs font-semibold text-ink-soft">
                {description}
              </p>
            ) : null}
          </div>
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </header>

      <div className="mt-4">{children}</div>
    </section>
  );
}

interface FieldProps {
  label: string;
  hint?: string;
  htmlFor?: string;
  className?: string;
  children: ReactNode;
}

export function Field({
  label,
  hint,
  htmlFor,
  className = '',
  children,
}: FieldProps) {
  return (
    <label
      className={`flex flex-col gap-1 text-sm font-extrabold ${className}`.trim()}
      htmlFor={htmlFor}
    >
      <span>{label}</span>
      {children}
      {hint ? (
        <span className="text-xs font-semibold text-ink-soft">{hint}</span>
      ) : null}
    </label>
  );
}

export function CountBadge({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full border-2 border-ink/20 bg-white/70 px-2.5 py-0.5 text-[0.7rem] font-black text-ink-soft">
      {children}
    </span>
  );
}

export interface TabItem {
  id: string;
  label: string;
}

interface TabsProps {
  items: ReadonlyArray<TabItem>;
  value: string;
  onChange: (id: string) => void;
  className?: string;
}

export function Tabs({ items, value, onChange, className = '' }: TabsProps) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const focusTab = (index: number) => {
    const next = (index + items.length) % items.length;
    onChange(items[next].id);
    tabRefs.current[next]?.focus();
  };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      focusTab(index + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      focusTab(index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusTab(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusTab(items.length - 1);
    }
  };

  return (
    <div
      aria-label="Secciones del panel"
      className={`inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border-2 border-ink/15 bg-white/50 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`.trim()}
      role="tablist"
    >
      {items.map((item, index) => {
        const selected = item.id === value;

        return (
          <button
            aria-controls={`panel-${item.id}`}
            aria-selected={selected}
            className={`shrink-0 cursor-pointer rounded-lg border-2 px-3 py-1.5 text-sm whitespace-nowrap transition ${
              selected
                ? 'border-ink bg-marigold font-black text-ink shadow-kite-sm'
                : 'border-transparent font-bold text-ink-soft hover:bg-white/80 hover:text-ink'
            }`}
            id={`tab-${item.id}`}
            key={item.id}
            onClick={() => onChange(item.id)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            ref={(element) => {
              tabRefs.current[index] = element;
            }}
            role="tab"
            tabIndex={selected ? 0 : -1}
            type="button"
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

interface TabPanelProps {
  id: string;
  active: boolean;
  children: ReactNode;
}

export function TabPanel({ id, active, children }: TabPanelProps) {
  return (
    <div
      aria-labelledby={`tab-${id}`}
      hidden={!active}
      id={`panel-${id}`}
      role="tabpanel"
    >
      {children}
    </div>
  );
}
