// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Button, Field, Input } from '@office-imp/ui';
import { CodeField, PasswordField, RESEND_SECONDS, resendLabel, useCooldown } from '../lib/accountFields';
import { api, errMsg } from '../lib/api';
import { t } from '../lib/i18n';
import { toast, useSession } from '../lib/session';
import { AuthShell, ErrorNote } from './Shell';

/**
 * "Esqueci minha senha": pede o código e, na mesma tela, define a senha nova. O `requestId` fica só
 * na memória desta página: sem ele, o código do e-mail não serve para nada.
 */
export function Forgot() {
  const { me } = useSession();
  const loc = useLocation();
  const nav = useNavigate();
  const [available, setAvailable] = useState(true);
  const [login, setLogin] = useState<string>(loc.state?.username ?? '');
  const [requestId, setRequestId] = useState('');
  const [code, setCode] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wait, startWait] = useCooldown();

  useEffect(() => {
    api
      .get('/api/version')
      .then((v) => setAvailable(v.passwordRecovery !== false))
      .catch(() => {});
  }, []);

  if (me) return <Navigate to="/" replace />;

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
  const ask = () =>
    run(async () => {
      const r = await api.post('/api/auth/forgot', { login: login.trim().toLowerCase() });
      setRequestId(r.requestId);
      setCode('');
      startWait(RESEND_SECONDS);
    });
  const save = () => {
    if (next !== again) return setError(t('gate.pwMismatch', 'As duas senhas novas não são iguais.'));
    void run(async () => {
      const r = await api.post('/api/auth/reset', { requestId, code, password: next });
      toast(t('forgot.done', 'Senha redefinida. Entre com a senha nova.'), 'ok');
      nav({ pathname: '/login', search: loc.search }, { replace: true, state: { username: r.username } });
    });
  };
  const back = (
    <Link to={{ pathname: '/login', search: loc.search }} className="block text-center text-xs text-muted hover:text-gold">
      {t('forgot.back', 'Voltar para o login')}
    </Link>
  );

  if (!available) {
    return (
      <AuthShell title={t('forgot.title', 'Esqueci minha senha')}>
        <p className="text-sm text-stone-300" data-testid="forgot-off">
          {t('forgot.off', 'A recuperação por e-mail ainda não foi ligada neste escritório. Peça à administração para redefinir a sua senha.')}
        </p>
        {back}
      </AuthShell>
    );
  }

  if (!requestId) {
    return (
      <AuthShell title={t('forgot.title', 'Esqueci minha senha')} subtitle={t('forgot.subtitle', 'Enviamos um código de 6 dígitos para o e-mail confirmado na sua conta.')}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask();
          }}
          className="space-y-3"
        >
          <Field label={t('forgot.login', 'Usuário ou e-mail de recuperação')}>
            <Input name="login" value={login} onChange={(e) => setLogin(e.target.value)} autoCapitalize="none" autoComplete="username" autoFocus required />
          </Field>
          <ErrorNote>{error}</ErrorNote>
          <Button type="submit" disabled={busy || !login.trim()} className="w-full">
            {busy ? t('app.wait', 'Aguarde…') : t('forgot.send', 'Enviar código')}
          </Button>
        </form>
        {back}
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t('forgot.codeTitle', 'Crie uma senha nova')} subtitle={t('forgot.codeSubtitle', 'Se a conta “{{login}}” tiver um e-mail confirmado, o código chega em instantes e vale por 10 minutos.', { login: login.trim() })}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        className="space-y-3"
      >
        {/* para o gerenciador de senhas atualizar a conta certa */}
        <input type="text" name="username" value={login.trim()} autoComplete="username" readOnly hidden />
        <CodeField value={code} onChange={setCode} autoFocus />
        <PasswordField name="next" label={t('gate.pwNew', 'Nova senha (mínimo de 8 caracteres)')} value={next} onChange={(e) => setNext(e.target.value)} minLength={8} autoComplete="new-password" required />
        <PasswordField name="again" label={t('gate.pwAgain', 'Repita a nova senha')} value={again} onChange={(e) => setAgain(e.target.value)} minLength={8} autoComplete="new-password" required />
        <ErrorNote>{error}</ErrorNote>
        <Button type="submit" disabled={busy || code.length < 6} className="w-full">
          {busy ? t('app.wait', 'Aguarde…') : t('forgot.save', 'Salvar a senha nova')}
        </Button>
      </form>
      <div className="flex gap-2">
        <Button small variant="subtle" className="flex-1" disabled={busy || wait > 0} onClick={() => void ask()} data-testid="forgot-resend">
          {resendLabel(wait)}
        </Button>
        <Button
          small
          variant="subtle"
          className="flex-1"
          onClick={() => {
            setRequestId('');
            setError('');
          }}
        >
          {t('forgot.other', 'Usar outra conta')}
        </Button>
      </div>
      <p className="text-xs leading-relaxed text-muted">{t('forgot.help', 'Não chegou? Veja no spam. Se a conta não tem e-mail confirmado, só a administração pode redefinir a senha.')}</p>
      {back}
    </AuthShell>
  );
}
