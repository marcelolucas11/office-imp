// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'ghost' | 'subtle' | 'danger';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-gold text-ink hover:bg-gold-soft font-semibold',
  ghost: 'border border-white/10 text-stone-100 hover:border-gold/60 hover:text-gold',
  subtle: 'bg-white/[0.07] text-stone-100 hover:bg-white/[0.12]',
  danger: 'bg-danger/90 text-white hover:bg-danger font-semibold',
};

export function Button({ variant = 'primary', small, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      className={cx('inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50', small ? 'px-2.5 py-1 text-xs' : 'px-4 py-2 text-sm', VARIANT[variant], className)}
    />
  );
}

/**
 * Estado visual de um botão de ícone:
 *  - `on`: ligado (microfone, câmera) · `off`: desligado/silenciado (vermelho discreto)
 *  - `live`: você está transmitindo algo (tela, mão levantada) · `active`: menu ou painel aberto
 *  - `accent`: opção escolhida/ligada (dourado suave)
 */
export type IconTone = 'default' | 'on' | 'off' | 'live' | 'active' | 'accent';
export const ICON_TONE: Record<IconTone, string> = {
  default: 'text-stone-200 hover:bg-white/[0.08] hover:text-white',
  on: 'bg-white/[0.08] text-white hover:bg-white/[0.13]',
  off: 'bg-danger/[0.16] text-red-400 hover:bg-danger/25 hover:text-red-300',
  live: 'bg-gold text-ink hover:bg-gold-soft',
  active: 'bg-white/[0.12] text-white',
  accent: 'bg-gold/15 text-gold hover:bg-gold/25',
};

/** Dica escura que aparece sobre o botão com o mouse (no lugar do `title` do sistema). */
export function Tip({ children, side = 'top' }: { children: ReactNode; side?: 'top' | 'bottom' }) {
  return (
    <span role="tooltip" className="oi-tip" data-side={side}>
      {children}
    </span>
  );
}

export function IconButton({
  active,
  danger,
  tone,
  label,
  tip,
  tipSide,
  small,
  shape = 'square',
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean;
  danger?: boolean;
  tone?: IconTone;
  label: string;
  tip?: ReactNode | false;
  tipSide?: 'top' | 'bottom';
  small?: boolean;
  /** `left`: metade esquerda de um botão com seta · `wide`: largura pelo conteúdo. */
  shape?: 'square' | 'left' | 'wide';
  ref?: Ref<HTMLButtonElement>;
}) {
  const look: IconTone = tone ?? (active ? 'active' : 'default');
  const h = small ? 'h-8' : 'h-10';
  return (
    <button
      type="button"
      aria-label={label}
      {...rest}
      className={cx(
        'oi-has-tip relative grid shrink-0 place-items-center transition-colors duration-150 disabled:pointer-events-none disabled:opacity-35',
        shape === 'wide' ? cx(h, 'px-2.5') : cx(h, small ? 'w-8' : 'w-10'),
        shape === 'left' ? 'rounded-l-xl' : small ? 'rounded-lg' : 'rounded-xl',
        danger ? 'bg-danger/90 text-white hover:bg-danger' : ICON_TONE[look],
        className,
      )}
    >
      {children}
      {tip === false ? null : <Tip side={tipSide}>{tip ?? label}</Tip>}
    </button>
  );
}

/** Barra deslizante com o trecho preenchido em dourado. */
export function Range({ value, min = 0, max = 100, onChange, className, style, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'type'> & { value: number; min?: number; max?: number; onChange: (v: number) => void }) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <input
      type="range"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      {...rest}
      className={cx('oi-range', className)}
      style={{ ...style, ['--fill' as string]: `${Math.max(0, Math.min(100, pct))}%` }}
    />
  );
}

/** Escolha entre poucas opções lado a lado (ex.: Leve · Normal · Forte). */
export function Segmented<T extends string>({ value, options, onChange, label, className, testid, full }: { value: T; options: { id: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; label: string; className?: string; testid?: string; full?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} data-testid={testid} className={cx('inline-flex gap-0.5 rounded-xl bg-white/[0.05] p-0.5 ring-1 ring-inset ring-white/[0.06]', full && 'flex w-full', className)}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          title={o.title}
          data-testid={testid ? `${testid}-${o.id}` : undefined}
          onClick={() => onChange(o.id)}
          className={cx('rounded-[10px] px-3 py-1.5 text-xs font-medium transition-colors', full && 'flex-1', value === o.id ? 'bg-panel-3 text-gold shadow-[0_1px_2px_rgba(0,0,0,0.4)] ring-1 ring-inset ring-gold/25' : 'text-muted hover:text-stone-100')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const fieldCls = 'w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm text-stone-100 placeholder:text-muted focus:border-gold focus:outline-none';

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={cx(fieldCls, className)} />;
}
export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={cx(fieldCls, 'min-h-20', className)} />;
}
export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...rest} className={cx(fieldCls, className)}>
      {children}
    </select>
  );
}

export function Field({ label, hint, children, group }: { label: string; hint?: string; children: ReactNode; group?: boolean }) {
  // "group": vários controles sob um mesmo rótulo (não usa <label>, que ativaria só o primeiro)
  const Tag = group ? 'div' : 'label';
  return (
    <Tag className="block space-y-1">
      <span className="block text-xs font-medium text-stone-300">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] leading-snug text-muted">{hint}</span> : null}
    </Tag>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('rounded-2xl border border-line bg-panel p-4', className)}>{children}</div>;
}

export function Badge({ color = 'gold', children }: { color?: 'gold' | 'gray' | 'green' | 'red' | 'yellow'; children: ReactNode }) {
  const c = { gold: 'bg-gold/15 text-gold', gray: 'bg-panel-3 text-muted', green: 'bg-ok/15 text-ok', red: 'bg-danger/15 text-danger', yellow: 'bg-warn/15 text-warn' }[color];
  return <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium', c)}>{children}</span>;
}

export function Toggle({ checked, onChange, label, disabled, hint, testid }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; hint?: ReactNode; testid?: string }) {
  return (
    <label className={cx('flex cursor-pointer items-start gap-3 text-sm', disabled && 'cursor-not-allowed opacity-50')} data-testid={testid}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx('relative mt-px h-5 w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-gold' : 'bg-white/15')}
      >
        <span className={cx('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.4)] transition-[left]', checked ? 'left-[18px]' : 'left-0.5')} />
      </button>
      <span className="min-w-0">
        <span className="block leading-5">{label}</span>
        {hint ? <span className="mt-0.5 block text-xs leading-snug text-muted">{hint}</span> : null}
      </span>
    </label>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cx('inline-block h-4 w-4 animate-spin rounded-full border-2 border-gold border-t-transparent', className)} />;
}

/** "X" de fechar, de traço (igual aos ícones da interface). */
export function CloseGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

/**
 * `keepOnBackdrop`: clicar fora da caixa não fecha (formulários, para não perder o que foi preenchido;
 * fecha só pelo X, Cancelar ou Esc).
 */
export function Modal({ title, onClose, children, wide, footer, bodyClass, testid, keepOnBackdrop }: { title: string; onClose?: () => void; children: ReactNode; wide?: boolean | 'full' | 'lg'; footer?: ReactNode; bodyClass?: string; testid?: string; keepOnBackdrop?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4" onMouseDown={(e) => !keepOnBackdrop && e.target === e.currentTarget && onClose?.()}>
      <div
        role="dialog"
        aria-label={title}
        data-testid={testid}
        className={cx('oi-pop flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-panel shadow-[0_24px_64px_rgba(0,0,0,0.6)]', wide === 'full' ? 'h-[92vh] max-w-[96vw]' : wide === 'lg' ? 'max-w-3xl' : wide ? 'max-w-4xl' : 'max-w-md')}
      >
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.06] py-3 pl-5 pr-3">
          <h2 className="text-[15px] font-semibold text-gold">{title}</h2>
          {onClose ? (
            <button type="button" aria-label="Fechar" title="Fechar" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-lg text-muted transition-colors hover:bg-white/[0.08] hover:text-stone-100">
              <CloseGlyph />
            </button>
          ) : null}
        </div>
        <div className={cx('min-h-0 flex-1 overflow-auto', bodyClass ?? 'p-5')}>{children}</div>
        {footer ? <div className="flex justify-end gap-2 border-t border-white/[0.06] px-5 py-3">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode; badge?: number }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-1 border-b border-line">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onChange(t.id)}
          className={cx('-mb-px border-b-2 px-3 py-2 text-sm transition-colors', value === t.id ? 'border-gold text-gold' : 'border-transparent text-muted hover:text-stone-100')}
        >
          {t.label}
          {t.badge ? <span className="ml-1.5 rounded-full bg-danger px-1.5 text-[10px] font-bold text-white">{t.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">{children}</div>;
}
