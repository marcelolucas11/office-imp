// SPDX-License-Identifier: AGPL-3.0-only
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { areaCenter, isAdminRole, type Status, type TrackedStatus } from '@office-imp/shared';
import { Button, Spinner } from '@office-imp/ui';
import { bus } from '../game/bus';
import { net } from '../game/net';
import { useGame } from '../game/store';
import { api, errMsg } from '../lib/api';
import { t } from '../lib/i18n';
import { desktop, toast, useSession } from '../lib/session';
import { av, useAv } from './av';
import { ColorTab, hasVariants } from './ColorTab';
import { BottomBar, MiniMap, SidePanel, VideoBar } from './Hud';
import { CAM_KEY, MIC_KEY } from './kit';
import { hintBottom, useBarChips } from './Dock';
import { DeskEditBar } from './DeskEditBar';
import { MiniMode } from './MiniMode';
import { CalendarModal, CustomStatusModal, DeskModal, MyDeskModal, ObjectModal, ProfileModal, SettingsModal } from './Modals';
import { AvatarModal } from './AvatarEditor';
import { RadioDock, RadioModal } from './Radio';
import { createGame } from './scene';
import { playSound, primeSounds, setSoundConfig, setSoundDnd, setSoundOutput } from './sounds';
import { WavePopups } from './WavePopup';
import { Emo, EmoText } from '../lib/icons';

const Mapmaker = lazy(() => import('./Mapmaker'));
const AdminPanel = lazy(() => import('../admin/AdminPage').then((m) => ({ default: m.AdminPanel })));

/**
 * Painel do ADM dentro do escritório: cobre o mapa, mas deixa a fileira de vídeos (em cima) e a
 * barra de microfone/câmera/tela (embaixo) à vista. A conexão e as chamadas seguem normalmente.
 */
/** Telas de configuração em que clicar fora não pode mandar para o Modo Mini automático. */
const BUSY_MODALS = new Set(['settings', 'mapmaker', 'avatar', 'customStatus', 'myDesk']);

function AdminOverlay() {
  const section = useGame((s) => s.admin);
  const hidden = useGame((s) => s.mini && !s.miniExt);
  const canOpen = useSession((s) => isAdminRole(s.me?.role));
  if (!section || !canOpen) return null;
  const close = () => useGame.setState({ admin: null });
  // no Modo Mini o painel só fica escondido (não desmonta): o que estava sendo preenchido (ex.: login
  // de funcionário pela metade) continua lá ao voltar
  return (
    <div className={`absolute inset-x-3 bottom-24 top-32 z-[25]${hidden ? ' hidden' : ''}`} aria-hidden={hidden || undefined} onKeyDown={(e) => e.key === 'Escape' && !useGame.getState().modal && close()}>
      <Suspense
        fallback={
          <div className="grid h-full place-items-center rounded-2xl border border-line bg-ink">
            <Spinner />
          </div>
        }
      >
        <AdminPanel section={section as any} onSection={(s) => useGame.setState({ admin: s })} onClose={close} />
      </Suspense>
    </div>
  );
}

function GameCanvas() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const game = createGame(ref.current!);
    return () => game.destroy();
  }, []);
  return <div ref={ref} className="absolute inset-0" data-testid="game" />;
}

function kickText(reason: string | null): string {
  switch (reason) {
    case 'other_session':
      return t('kick.other', 'Você entrou neste escritório em outra janela ou dispositivo.');
    case 'removed':
      return t('kick.removed', 'O seu acesso a este escritório foi removido.');
    case 'password_reset':
      return t('kick.password', 'A senha desta conta foi redefinida. Entre de novo com a senha nova.');
    case 'invite_expired':
      return t('kick.expired', 'O seu convite expirou. Obrigado pela visita!');
    case 'invite_revoked':
      return t('kick.revoked', 'O convite foi encerrado pela administração.');
    case 'office_deleted':
      return t('kick.deleted', 'Este escritório foi excluído.');
    default:
      return t('kick.generic', 'A sua sessão neste escritório foi encerrada.');
  }
}

/** Atalhos de status, sons e avisos de atualização. "Ausente" é só manual (nunca automático). */
function useOfficeBehaviors() {
  const forceUpdateAt = useGame((s) => s.forceUpdateAt);
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => {
    const setStatus = (s: TrackedStatus) => {
      if (useGame.getState().phase !== 'online') return;
      net.setStatus(s);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const k = e.key.toLowerCase();
      // ⌘/Ctrl + D: microfone · ⌘/Ctrl + E: câmera (como no Google Meet)
      if (k === MIC_KEY.toLowerCase() || k === CAM_KEY.toLowerCase()) {
        const g = useGame.getState();
        if (g.phase !== 'online' || g.modal?.kind === 'mapmaker') return;
        e.preventDefault();
        if (e.repeat || g.players[g.meId]?.status === 'DND') return;
        const st = useAv.getState();
        if (k === MIC_KEY.toLowerCase()) void av.setMic(!st.mic, true);
        else void av.setCam(!st.cam);
        return;
      }
      const s: Status | null = k === 'o' ? 'AVAILABLE' : k === 'i' ? 'BUSY' : k === 'u' ? 'DND' : null;
      if (!s) return;
      e.preventDefault();
      setStatus(s);
    };
    window.addEventListener('keydown', onKey, true);
    const offDesk = desktop?.onStatusShortcut((s) => setStatus(s as TrackedStatus));
    const offMini = desktop?.onMiniChanged((on) => useGame.setState({ mini: on }));
    const offVisible = desktop?.onWindowVisible?.((visible) => useGame.setState({ winHidden: !visible }));
    const offSound = bus.on('sound', (k) => playSound(k));
    const offPrime = primeSounds();
    // os sons de aviso tocam na saída de som escolhida nas Configurações
    setSoundOutput(useAv.getState().outId);
    // regras de som do escritório (Painel do ADM → Sons) e "Não incomodar", sempre em dia
    const syncSounds = (g: ReturnType<typeof useGame.getState>) => {
      setSoundConfig(g.office?.settings.sounds);
      setSoundDnd(g.players[g.meId]?.status === 'DND');
    };
    syncSounds(useGame.getState());
    const offGame = useGame.subscribe((g, prev) => {
      if (g.office !== prev.office || g.players !== prev.players || g.meId !== prev.meId) syncSounds(g);
      // conexão com o escritório caiu / voltou
      const down = g.link === 'weak' || g.phase === 'reconnecting';
      const wasDown = prev.link === 'weak' || prev.phase === 'reconnecting';
      if (down && !wasDown && prev.phase === 'online') playSound('netDown');
      if (!down && wasDown && g.phase === 'online') playSound('netBack');
    });
    // compartilhamento de tela começou/terminou: o seu, ou de quem já está conversando com você
    // (chegar perto de quem já estava compartilhando não toca)
    const offAv = useAv.subscribe((st, prev) => {
      if (st.outId !== prev.outId) setSoundOutput(st.outId);
      if (st.screen !== prev.screen) {
        playSound(st.screen ? 'screen' : 'screenStop');
        return;
      }
      if (st.peers === prev.peers) return;
      const before = new Map(prev.peers.map((p) => [p.id, p]));
      if (st.peers.some((p) => p.screenOn && before.get(p.id)?.live && !before.get(p.id)?.screenOn)) playSound('screen');
      else if (st.peers.some((p) => !p.screenOn && p.live && before.get(p.id)?.screenOn)) playSound('screenStop');
    });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      offDesk?.();
      offMini?.();
      offVisible?.();
      offSound();
      offPrime();
      offGame();
      offAv();
    };
  }, []);

  // janela escondida ou minimizada, aba em segundo plano e Modo Mini: nenhuma animação da interface
  // roda (no app desktop a janela escondida continua sendo desenhada, para a call não parar)
  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const g = useGame.getState();
      if (document.hidden || g.winHidden || g.mini) root.setAttribute('data-still', '');
      else root.removeAttribute('data-still');
    };
    apply();
    const off = useGame.subscribe((st, prev) => {
      if (st.winHidden !== prev.winHidden || st.mini !== prev.mini) apply();
    });
    document.addEventListener('visibilitychange', apply);
    return () => {
      off();
      document.removeEventListener('visibilitychange', apply);
      root.removeAttribute('data-still');
    };
  }, []);

  // "Atualizar todos agora": contagem regressiva e recarga
  useEffect(() => {
    if (!forceUpdateAt) return setLeft(null);
    const tick = () => {
      const s = Math.ceil((forceUpdateAt - Date.now()) / 1000);
      setLeft(Math.max(0, s));
      if (s <= 0) {
        clearInterval(id);
        if (desktop) desktop.installUpdateNow();
        else location.reload();
      }
    };
    const id = window.setInterval(tick, 500);
    tick();
    return () => clearInterval(id);
  }, [forceUpdateAt]);

  return left;
}

function TopLeft() {
  const office = useGame((s) => s.office);
  const me = useGame((s) => s.players[s.meId]);
  const map = useGame((s) => s.map);
  const recordings = useGame((s) => s.recordings);
  const desks = useGame((s) => s.desks);
  const hide = useGame((s) => s.mini && !s.miniExt);
  const role = useSession((s) => s.me?.role);
  const isUser = useSession((s) => s.me?.kind === 'user');
  const [busy, setBusy] = useState(false);
  if (!office || !me || hide) return null;
  const area = me.areaId ? map?.areas.find((a) => a.id === me.areaId) : null;
  const rec = area ? recordings[area.id] : undefined;
  const deskOwner = area?.desk ? desks.find((d) => d.id === area.deskId)?.userName : null;
  const areaName = area?.desk ? (deskOwner ? t('area.deskOf', 'Mesa de {{name}}', { name: deskOwner }) : t('area.deskFree', 'Mesa livre')) : area?.name;
  const canStart = Boolean(area?.meeting && isUser && role !== 'GUEST' && (!office.settings.notesRestrictedToAdmins || isAdminRole(role)));
  const toggle = async () => {
    if (!area) return;
    setBusy(true);
    try {
      await api.post(rec ? '/api/meetings/stop' : '/api/meetings/start', { officeId: office.id, areaId: area.id });
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="pointer-events-none absolute left-3 top-3 z-20 flex max-w-[260px] flex-col items-start gap-2">
      <div className="rounded-xl border border-white/[0.08] bg-panel/90 px-3 py-1.5 text-[13px] font-semibold text-gold shadow-[0_8px_24px_rgba(0,0,0,0.45)]" data-testid="office-name">
        {office.name}
      </div>
      {area ? (
        <div className="flex items-center gap-1.5 rounded-xl border border-sky-400/30 bg-panel/90 px-3 py-1.5 text-xs shadow-[0_8px_24px_rgba(0,0,0,0.45)]" data-testid="area-badge">
          <Emo e="🔒" size={14} className="text-sky-300" /> <span className="truncate">{areaName}</span> <span className="shrink-0 text-muted">· {t('area.private', 'conversa privada')}</span>
        </div>
      ) : me.spotlight ? (
        <div className="rounded-xl border border-warn/50 bg-panel/90 px-3 py-1.5 text-xs shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
          <span className="text-warn">★</span> {t('area.spotlight', 'Você está no palco: todos ouvem e veem você.')}
        </div>
      ) : null}
      {rec ? (
        <div className="flex items-center gap-2 rounded-xl border border-danger/60 bg-panel/90 px-3 py-1.5 text-xs font-semibold text-red-200 shadow-[0_8px_24px_rgba(0,0,0,0.45)]" data-testid="rec-indicator">
          <span className="oi-pulse h-2 w-2 shrink-0 rounded-full bg-red-500" /> {t('rec.badge', 'Gravando áudio para notas')}
        </div>
      ) : null}
      {area?.meeting && (canStart || rec) ? (
        <div className="pointer-events-auto">
          <Button small variant={rec ? 'danger' : 'ghost'} disabled={busy} onClick={() => void toggle()} data-testid="notes-toggle">
            <EmoText text={rec ? t('rec.stop', 'Parar as notas') : t('rec.start', '📝 Iniciar notas de reunião')} />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** A conexão caiu e o app está voltando sozinho: aviso discreto, sem tirar ninguém do escritório nem da call. */
function LinkBanner() {
  const weak = useGame((s) => s.link === 'weak');
  if (!weak) return null;
  return (
    <div className="pointer-events-none absolute left-1/2 top-3 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border border-amber-400/50 bg-panel/95 px-4 py-1.5 text-xs text-amber-200 shadow-[0_8px_24px_rgba(0,0,0,0.45)]" data-testid="link-weak" role="status">
      <Spinner className="h-3.5 w-3.5" />
      {t('office.linkWeak', 'Conexão instável — reconectando… Você continua no escritório e na call.')}
    </div>
  );
}

function Hint() {
  const chips = useBarChips();
  const bottom = hintBottom(chips);
  const hint = useGame((s) => s.hint);
  const buildMode = useGame((s) => s.buildMode);
  const buildColor = useGame((s) => s.buildColor);
  const hide = useGame((s) => s.simplified || (s.mini && !s.miniExt) || Boolean(s.modal));
  const deskEdit = useGame((s) => s.deskEdit);
  if (hide) return null;
  if (buildMode) {
    return (
      <>
        {/* aba "Cor" no canto enquanto a Build Tool coloca o objeto */}
        {hasVariants(buildMode) ? (
          <div className="absolute bottom-24 left-3 z-20">
            <ColorTab testid="place-color" type={buildMode} color={buildColor ?? undefined} note={t('hint.buildColor', 'Cor do objeto que você vai colocar.')} onColor={(id) => useGame.setState({ buildColor: id })} />
          </div>
        ) : null}
        <div className="absolute left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-full border border-ok/60 bg-panel/95 py-1 pl-4 pr-1 text-xs shadow-[0_8px_24px_rgba(0,0,0,0.45)]" style={{ bottom }}>
          {t('hint.build', 'Clique na área verde da sua mesa para colocar o objeto.')}
          <button type="button" className="rounded-full px-2.5 py-1 font-medium text-gold hover:bg-gold/15" onClick={() => useGame.setState({ buildMode: null, buildProps: null, buildColor: null })}>
            {t('app.cancel', 'Cancelar')}
          </button>
        </div>
      </>
    );
  }
  // editando a mesa no mapa: a barra da edição ocupa este lugar
  if (!hint || deskEdit) return null;
  return (
    <div className="pointer-events-none absolute left-1/2 z-20 -translate-x-1/2 rounded-full border border-white/10 bg-panel/95 px-4 py-1.5 text-xs shadow-[0_8px_24px_rgba(0,0,0,0.45)]" style={{ bottom }} data-testid="hint">
      {hint.text}
    </div>
  );
}

function Modals() {
  const modal = useGame((s) => s.modal);
  if (!modal) return null;
  switch (modal.kind) {
    case 'object':
      return <ObjectModal object={modal.object} />;
    case 'desk':
      return <DeskModal deskId={modal.deskId} />;
    case 'myDesk':
      return <MyDeskModal initialTab={modal.tab} decorId={modal.decorId} />;
    case 'profile':
      return <ProfileModal playerId={modal.playerId} />;
    case 'settings':
      return <SettingsModal initialTab={modal.tab} />;
    case 'avatar':
      return <AvatarModal />;
    case 'customStatus':
      return <CustomStatusModal />;
    case 'radio':
      return <RadioModal />;
    case 'calendar':
      return <CalendarModal />;
    case 'mapmaker':
      return (
        <Suspense fallback={null}>
          <Mapmaker />
        </Suspense>
      );
    default:
      return null;
  }
}

export default function OfficePage() {
  const { slug = '', areaId } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const phase = useGame((s) => s.phase);
  const map = useGame((s) => s.map);
  const error = useGame((s) => s.error);
  const errorCode = useGame((s) => s.errorCode);
  const kickReason = useGame((s) => s.kickReason);
  const canAdmin = useGame((s) => s.canAdmin);
  const left = useOfficeBehaviors();
  const deepLinked = useRef(false);
  const officeName = useGame((s) => (s.phase === 'online' ? s.office?.name ?? null : null));

  // app desktop: avisa em que escritório a pessoa está (ícone da barra de menus e Modo Mini automático)
  useEffect(() => {
    desktop?.setOffice?.(officeName);
  }, [officeName]);
  // app desktop: com o Painel do ADM ou uma tela de configuração aberta, clicar fora da janela não
  // joga o escritório no Modo Mini (a pessoa está no meio de uma configuração)
  useEffect(() => {
    if (!desktop?.setBusy) return;
    const busyOf = (g: ReturnType<typeof useGame.getState>) => Boolean(g.admin) || BUSY_MODALS.has(g.modal?.kind ?? '');
    let last = busyOf(useGame.getState());
    desktop.setBusy(last);
    const off = useGame.subscribe((g) => {
      const b = busyOf(g);
      if (b !== last) desktop?.setBusy?.((last = b));
    });
    return () => {
      off();
      desktop?.setBusy?.(false);
    };
  }, []);
  useEffect(() => {
    const offLeave = desktop?.onLeaveOffice?.(() => nav('/'));
    // tampa fechada / suspensão: o avatar sai do escritório na hora e volta quando o computador acordar
    const offPower = desktop?.onPower?.((ev) => (ev.type === 'suspend' ? net.suspend(ev.reason) : net.resume()));
    const offIdle = desktop?.onIdle?.((st) => net.setIdle(st.idle, st.idleSec));
    const offSettings = desktop?.onOpenSettings?.(() => {
      if (useGame.getState().phase === 'online') useGame.setState({ mini: false, modal: { kind: 'settings' } });
    });
    return () => {
      desktop?.setOffice?.(null);
      useGame.setState({ mini: false, miniExt: false });
      offLeave?.();
      offPower?.();
      offIdle?.();
      offSettings?.();
    };
  }, [nav]);

  useEffect(() => {
    void net.connect(slug);
    av.start();
    // usado pelos testes de ponta a ponta
    (window as any).__oi = { game: useGame, av: useAv, net, bus };
    return () => {
      av.stop();
      net.disconnect();
    };
  }, [slug]);

  // link direto para uma sala (agenda) e atalho para abrir o Mapmaker
  useEffect(() => {
    if (phase !== 'online' || deepLinked.current) return;
    deepLinked.current = true;
    const area = areaId ? useGame.getState().map?.areas.find((a) => a.id === areaId) : null;
    if (area) net.send('teleport', areaCenter(area));
    if (new URLSearchParams(location.search).get('mapmaker') === '1' && canAdmin) useGame.setState({ modal: { kind: 'mapmaker' } });
  }, [phase, areaId, canAdmin]);

  // o Painel do ADM (aberto aqui dentro) pode mandar para este ou outro escritório, com ou sem o Mapmaker
  useEffect(() => {
    useGame.setState({ admin: null });
  }, [slug, loc.key]);
  useEffect(() => {
    if (phase !== 'online' || !deepLinked.current) return;
    if (new URLSearchParams(loc.search).get('mapmaker') !== '1') return;
    if (canAdmin) useGame.setState({ admin: null, modal: { kind: 'mapmaker' } });
    nav({ pathname: loc.pathname, search: '' }, { replace: true });
  }, [phase, loc.search, loc.key, canAdmin]);

  if (phase === 'error' || phase === 'kicked') {
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="max-w-md space-y-4 rounded-2xl border border-line bg-panel p-6 text-center" data-testid="office-blocked">
          <div className="flex justify-center"><Emo e={phase === 'kicked' ? '👋' : '🚪'} size={56} /></div>
          <p className="text-sm">{phase === 'kicked' ? kickText(kickReason) : error}</p>
          {errorCode === 'invite_required' ? <p className="text-xs text-muted">{t('office.inviteRequired', 'Cole o link de convite na tela inicial para ativar o seu acesso.')}</p> : null}
          <div className="flex justify-center gap-2">
            {phase === 'kicked' && kickReason === 'other_session' ? <Button onClick={() => void net.connect(slug)}>{t('office.retake', 'Usar aqui')}</Button> : null}
            <Link to="/">
              <Button variant="ghost">{t('office.home', 'Voltar ao início')}</Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full select-none overflow-hidden bg-ink" data-testid="office" data-phase={phase}>
      {map ? <GameCanvas /> : null}
      {phase === 'online' ? (
        <>
          <VideoBar />
          <LinkBanner />
          <TopLeft />
          <MiniMap />
          <SidePanel />
          <Hint />
          <DeskEditBar />
          <RadioDock />
          <BottomBar />
          <AdminOverlay />
          <Modals />
          <WavePopups />
          <MiniMode />
        </>
      ) : null}
      {phase === 'connecting' || phase === 'reconnecting' || phase === 'idle' || phase === 'paused' ? (
        <div className="absolute inset-0 z-50 grid place-items-center bg-ink/80">
          <div className="flex max-w-sm flex-col items-center gap-3 text-center text-sm text-muted">
            {phase === 'paused' ? <Emo e="💤" size={40} /> : <Spinner className="h-6 w-6" />}
            {phase === 'paused'
              ? t('office.paused', 'Você saiu do escritório porque o computador entrou em suspensão. Ao acordar, você entra de novo sozinho.')
              : phase === 'reconnecting'
                ? t('office.reconnecting', 'Reconectando…')
                : t('office.connecting', 'Entrando no escritório…')}
            {phase === 'paused' ? (
              <Button small onClick={() => net.resume()}>
                {t('office.rejoin', 'Entrar de novo')}
              </Button>
            ) : null}
            <Button small variant="ghost" onClick={() => nav('/')}>
              {t('app.cancel', 'Cancelar')}
            </Button>
          </div>
        </div>
      ) : null}
      {left !== null ? (
        <div className="absolute left-1/2 top-1/3 z-[60] -translate-x-1/2 rounded-2xl border border-gold bg-panel px-6 py-4 text-center shadow-2xl" data-testid="force-update">
          <p className="text-sm font-semibold text-gold">{t('update.forced', 'O app será atualizado')}</p>
          <p className="mt-1 text-xs text-muted">{t('update.forcedIn', 'Recarregando em {{n}} s. Você volta para o mesmo lugar.', { n: left })}</p>
        </div>
      ) : null}
    </div>
  );
}
