// SPDX-License-Identifier: AGPL-3.0-only
// E-mail de recuperação da própria conta: cadastrar (com código de 6 dígitos), trocar e remover.
import { useState } from 'react';
import { Badge, Button, Field, Input } from '@office-imp/ui';
import { isAdminRole } from '@office-imp/shared';
import { CodeField, PasswordField, RESEND_SECONDS, resendLabel, useCooldown } from '../lib/accountFields';
import { api, errMsg } from '../lib/api';
import { t } from '../lib/i18n';
import { Ico } from '../lib/icons';
import { toast, useSession } from '../lib/session';
import { ErrorNote } from '../pages/Shell';

type Step = 'view' | 'email' | 'code' | 'remove';

export function RecoveryEmail() {
  const me = useSession((s) => s.me);
  const refresh = useSession((s) => s.refresh);
  const current = me?.recoveryEmail ?? null;
  const [step, setStep] = useState<Step>('view');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [requestId, setRequestId] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wait, startWait] = useCooldown();

  const go = (s: Step) => {
    setStep(s);
    setError('');
    if (s === 'view') {
      setEmail('');
      setPassword('');
      setCode('');
    }
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const send = () =>
    run(async () => {
      const r = await api.post('/api/auth/email/begin', { email: email.trim(), password });
      setRequestId(r.requestId);
      setCode('');
      setStep('code');
      startWait(RESEND_SECONDS);
    });
  const confirm = () =>
    run(async () => {
      await api.post('/api/auth/email/confirm', { requestId, code });
      await refresh();
      go('view');
      toast(t('recovery.saved', 'E-mail confirmado. Se esquecer a senha, o código vai para ele.'), 'ok');
    });
  const remove = () =>
    run(async () => {
      await api.post('/api/auth/email/remove', { password });
      await refresh();
      go('view');
      toast(t('recovery.removed', 'E-mail de recuperação removido.'), 'ok');
    });
  const cancel = (
    <Button small variant="subtle" onClick={() => go('view')}>
      {t('app.cancel', 'Cancelar')}
    </Button>
  );
  const form = (onSubmit: () => void, children: React.ReactNode) => (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  );
  const passwordField = <PasswordField name="currentPassword" label={t('recovery.password', 'Sua senha atual')} hint={t('recovery.passwordHint', 'Para ter certeza de que é você.')} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />;

  if (!current && !me?.recoveryAvailable) {
    return (
      <p className="text-xs leading-snug text-muted" data-testid="recovery-off">
        {isAdminRole(me?.role) ? t('recovery.offAdmin', 'Para usar, um Dono precisa configurar antes o envio de e-mail em Painel do ADM → Configurações → E-mail (SMTP).') : t('recovery.off', 'Ainda não está disponível: a administração precisa ligar o envio de e-mail.')}
      </p>
    );
  }

  return (
    <div className="space-y-3" data-testid="recovery-email">
      {step !== 'code' && current ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-white/[0.04] px-3 py-2.5 ring-1 ring-inset ring-white/[0.05]">
          <Ico name="mail" size={16} className="text-muted" />
          <span className="min-w-0 flex-1 truncate text-sm">{current.masked}</span>
          <Badge color="green">{t('recovery.confirmed', 'confirmado')}</Badge>
        </div>
      ) : null}
      {step === 'view' ? (
        <div className="flex flex-wrap gap-2">
          {me?.recoveryAvailable ? (
            <Button small variant={current ? 'ghost' : 'primary'} onClick={() => go('email')} data-testid="recovery-edit">
              {current ? t('recovery.change', 'Trocar e-mail') : t('recovery.add', 'Adicionar e-mail')}
            </Button>
          ) : null}
          {current ? (
            <Button small variant="subtle" onClick={() => go('remove')} data-testid="recovery-remove">
              {t('app.remove', 'Remover')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {step === 'email'
        ? form(
            () => void send(),
            <>
              <Field label={current ? t('recovery.newEmail', 'Novo e-mail') : t('recovery.email', 'Seu e-mail')}>
                <Input name="recoveryEmail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={254} autoFocus required />
              </Field>
              {passwordField}
              <ErrorNote>{error}</ErrorNote>
              <div className="flex gap-2">
                <Button small type="submit" disabled={busy}>
                  {busy ? t('recovery.sending', 'Enviando…') : t('forgot.send', 'Enviar código')}
                </Button>
                {cancel}
              </div>
            </>,
          )
        : null}
      {step === 'code'
        ? form(
            () => void confirm(),
            <>
              <p className="text-xs leading-snug text-muted">{t('recovery.sent', 'Enviamos um código para {{email}}. Ele vale por 10 minutos. Não chegou? Veja no spam.', { email: email.trim() })}</p>
              <CodeField value={code} onChange={setCode} autoFocus />
              <ErrorNote>{error}</ErrorNote>
              <div className="flex flex-wrap gap-2">
                <Button small type="submit" disabled={busy || code.length < 6}>
                  {t('recovery.confirm', 'Confirmar e-mail')}
                </Button>
                <Button small variant="subtle" disabled={busy || wait > 0} onClick={() => void send()}>
                  {resendLabel(wait)}
                </Button>
                {cancel}
              </div>
            </>,
          )
        : null}
      {step === 'remove'
        ? form(
            () => void remove(),
            <>
              <p className="text-xs leading-snug text-muted">{t('recovery.removeHelp', 'Sem e-mail, só a administração consegue redefinir a sua senha.')}</p>
              {passwordField}
              <ErrorNote>{error}</ErrorNote>
              <div className="flex gap-2">
                <Button small variant="danger" type="submit" disabled={busy}>
                  {t('recovery.removeBtn', 'Remover e-mail')}
                </Button>
                {cancel}
              </div>
            </>,
          )
        : null}
    </div>
  );
}
