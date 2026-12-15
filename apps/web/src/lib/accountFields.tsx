// SPDX-License-Identifier: AGPL-3.0-only
// Campos usados nas telas de acesso e de conta: senha com o "olho", código de 6 dígitos e a espera
// para reenviar um código.
import { useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { Input, cx } from '@office-imp/ui';
import { t } from './i18n';
import { Ico } from './icons';

/** Senha com o olho no fim da linha: um clique mostra o que está escrito, outro esconde. */
export function PasswordField({ label, hint, className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'id'> & { label: string; hint?: string }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const caret = useRef<[number | null, number | null] | null>(null);
  const [visible, setVisible] = useState(false);
  const input = () => box.current?.querySelector('input') ?? null;

  // trocar o tipo do campo joga o cursor para o começo em alguns navegadores: devolve para onde estava
  useLayoutEffect(() => {
    const el = input();
    if (caret.current && el && document.activeElement === el) el.setSelectionRange(...caret.current);
    caret.current = null;
  }, [visible]);

  // ao enviar, volta a esconder (a tela pode estar sendo compartilhada, e o navegador não guarda a
  // senha no histórico de textos digitados)
  useEffect(() => {
    const form = box.current?.closest('form');
    if (!form) return;
    const hide = () => setVisible(false);
    form.addEventListener('submit', hide);
    return () => form.removeEventListener('submit', hide);
  }, []);

  const toggle = () => {
    const el = input();
    if (el && document.activeElement === el) caret.current = [el.selectionStart, el.selectionEnd];
    setVisible((v) => !v);
  };
  const action = visible ? t('password.hide', 'Ocultar senha') : t('password.show', 'Mostrar senha');
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-medium text-stone-300">
        {label}
      </label>
      <div ref={box} className="relative">
        <Input {...rest} id={id} type={visible ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} className={cx('pr-11', className)} />
        <button
          type="button"
          aria-label={action}
          title={action}
          aria-controls={id}
          data-testid="password-eye"
          // não tira o cursor de dentro do campo
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggle}
          className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-lg text-muted transition-colors hover:text-stone-100 focus-visible:text-gold"
        >
          <Ico name={visible ? 'eyeOff' : 'eye'} size={17} />
        </button>
      </div>
      {hint ? <p className="text-[11px] leading-snug text-muted">{hint}</p> : null}
    </div>
  );
}

/** Código de 6 dígitos recebido por e-mail (aceita colar com espaços). */
export function CodeField({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-medium text-stone-300">
        {t('code.label', 'Código de 6 dígitos')}
      </label>
      <Input
        id={id}
        name="emailCode"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        title={t('code.title', 'Os 6 números que chegaram no e-mail')}
        autoFocus={autoFocus}
        required
        className="text-center text-lg font-semibold tabular-nums tracking-[0.4em]"
      />
    </div>
  );
}

/** Segundos que faltam para poder pedir outro código. */
export function useCooldown(): [number, (seconds: number) => void] {
  const [until, setUntil] = useState(0);
  const [, tick] = useState(0);
  const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  useEffect(() => {
    if (!left) return;
    const id = window.setTimeout(() => tick((n) => n + 1), 1000);
    return () => clearTimeout(id);
  });
  return [left, (s) => setUntil(Date.now() + s * 1000)];
}

export const RESEND_SECONDS = 60;
export const resendLabel = (left: number) => (left ? t('code.resendIn', 'Reenviar em {{n}} s', { n: left }) : t('code.resend', 'Reenviar código'));
