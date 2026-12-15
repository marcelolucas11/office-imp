// SPDX-License-Identifier: AGPL-3.0-only
import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { isAdminRole } from '@office-imp/shared';
import { Button, CloseGlyph, Spinner, cx } from '@office-imp/ui';
import { t } from './lib/i18n';
import { desktop, useSession, useToasts } from './lib/session';
import { ChangePasswordGate, MonitoringGate, TotpGate } from './pages/Gates';
import { Forgot } from './pages/Forgot';
import { Home } from './pages/Home';
import { Invite } from './pages/Invite';
import { Login } from './pages/Login';
import { Setup } from './pages/Setup';
import { EmoText } from './lib/icons';

const OfficePage = lazy(() => import('./office/OfficePage'));
const AdminPage = lazy(() => import('./admin/AdminPage'));
// folha de sprites para conferência visual: só existe no servidor de desenvolvimento
const DevArt = import.meta.env.DEV ? lazy(() => import('./pages/DevArt')) : null;
// prévia de um escritório gerado na cena de verdade (Phaser), sem servidor: também só em desenvolvimento
const DevScene = import.meta.env.DEV ? lazy(() => import('./pages/DevScene')) : null;

export function Loading({ label }: { label?: string }) {
  return (
    <div className="grid h-full place-items-center">
      <div className="flex items-center gap-3 text-sm text-muted">
        <Spinner /> {label ?? t('app.loading', 'Carregando…')}
      </div>
    </div>
  );
}

function Toasts() {
  const { toasts, dismiss } = useToasts();
  return (
    <div className="pointer-events-none fixed right-4 top-4 z-[70] flex w-80 flex-col gap-2">
      {toasts.map((x) => (
        <div key={x.id} className={cx('oi-pop pointer-events-auto rounded-xl border bg-panel py-2.5 pl-3.5 pr-2 text-sm shadow-[0_18px_48px_rgba(0,0,0,0.55)]', x.kind === 'error' ? 'border-danger/50' : x.kind === 'ok' ? 'border-ok/40' : 'border-white/[0.08]')}>
          <div className="flex items-start gap-2">
            <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', x.kind === 'error' ? 'bg-danger' : x.kind === 'ok' ? 'bg-ok' : 'bg-gold')} />
            <span className="flex-1 whitespace-pre-wrap break-words leading-snug">
              <EmoText text={x.text} />
            </span>
            <button type="button" aria-label={t('app.close', 'Fechar')} title={t('app.close', 'Fechar')} className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-muted hover:bg-white/[0.08] hover:text-stone-100" onClick={() => dismiss(x.id)}>
              <CloseGlyph size={14} />
            </button>
          </div>
          {x.action ? (
            <Button
              small
              className="mt-2"
              onClick={() => {
                x.action!.run();
                dismiss(x.id);
              }}
            >
              {x.action.label}
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** Exige sessão e conclui as etapas obrigatórias (senha, 2FA, aviso de monitoramento). */
function Private({ children, admin }: { children: React.ReactNode; admin?: boolean }) {
  const { me, needsSetup } = useSession();
  const loc = useLocation();
  if (!me) return <Navigate to={needsSetup ? '/setup' : `/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  if (me.kind === 'user') {
    if (me.mustChangePassword) return <ChangePasswordGate />;
    if (me.mustSetupTotp) return <TotpGate />;
    if (!me.monitoringAccepted) return <MonitoringGate />;
  }
  if (admin && !isAdminRole(me.role)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function App() {
  const { loading, me, refresh } = useSession();

  useEffect(() => {
    void refresh().catch(() => {});
  }, [refresh]);

  // versão: recarrega o cliente web quando o servidor foi atualizado; no desktop, confere se há instalador novo
  useEffect(() => {
    if (!me) return;
    if (me.version !== __APP_VERSION__ && me.autoUpdateOnOpen) {
      const flag = `oi-reloaded-${me.version}`;
      if (!sessionStorage.getItem(flag)) {
        sessionStorage.setItem(flag, '1');
        location.reload();
        return;
      }
    }
    desktop?.checkUpdates(me.autoUpdateOnOpen);
  }, [me?.version, me?.autoUpdateOnOpen]);

  if (loading) return <Loading />;
  return (
    <>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/setup" element={<Setup />} />
          <Route path="/login" element={<Login />} />
          <Route path="/esqueci-a-senha" element={<Forgot />} />
          <Route path="/convite/:token" element={<Invite />} />
          <Route
            path="/"
            element={
              <Private>
                <Home />
              </Private>
            }
          />
          <Route
            path="/o/:slug"
            element={
              <Private>
                <OfficePage />
              </Private>
            }
          />
          <Route
            path="/o/:slug/sala/:areaId"
            element={
              <Private>
                <OfficePage />
              </Private>
            }
          />
          <Route
            path="/admin/*"
            element={
              <Private admin>
                <AdminPage />
              </Private>
            }
          />
          {DevArt ? <Route path="/dev/arte" element={<DevArt />} /> : null}
          {DevScene ? <Route path="/dev/cena" element={<DevScene />} /> : null}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <Toasts />
    </>
  );
}
