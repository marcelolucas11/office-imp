// SPDX-License-Identifier: AGPL-3.0-only
// Barra de baixo do escritório: você e o seu status (esquerda), microfone/câmera/tela e ações
// (centro) e os painéis de chat e participantes (direita). Cada botão de mídia tem uma seta com
// os dispositivos e a qualidade, e as Configurações são separadas por assunto.
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { EMOTES, STATUS_COLOR, STATUS_LABEL, can, deskSeat, isAdminRole, mapDesks, type TrackedStatus } from '@office-imp/shared';
import { ICON_TONE, IconButton, Spinner, Tip, cx, type IconTone } from '@office-imp/ui';
import { avatarPortrait } from '../game/art/avatar';
import { net } from '../game/net';
import { useGame } from '../game/store';
import { t } from '../lib/i18n';
import { Emo, EmoText, Ico, type IcoName } from '../lib/icons';
import { desktop, useSession } from '../lib/session';
import { av, useAv } from './av';
import { CAM_KEY, DeviceList, Kbd, LayoutPicker, MHead, MIC_KEY, MItem, MOD, MSep, MToggle, MicFilterPicker, Pop, STATUS_KEYS, ScreenQualityPicker, isMac, openSettings, useDevices, useDismiss } from './kit';

type Menu = 'status' | 'mic' | 'cam' | 'screen' | 'emotes' | 'layout' | 'more';

const DOCK = 'flex items-center gap-1 rounded-2xl border border-white/[0.08] bg-panel/95 p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.45)]';
const Divider = () => <span className="mx-1 h-6 w-px shrink-0 bg-white/10" aria-hidden="true" />;

/** Quantos avisos estão em cima da barra (seguindo alguém, som bloqueado, áudio/vídeo conectando). */
export function useBarChips(): number {
  const following = useGame((s) => Boolean(s.following));
  const blocked = useAv((s) => s.blocked);
  const conn = useAv((s) => s.conn === 'error' || s.conn === 'connecting');
  return Number(following) + Number(blocked) + Number(conn);
}

/** Altura (a partir de baixo) onde as dicas do mapa ficam, acima da barra e dos avisos dela. */
export const hintBottom = (chips: number) => (chips ? 82 + chips * 34 : 96);

/** Liga/desliga o Modo Mini (no app desktop, numa janela flutuante). */
export function setMiniMode(on: boolean) {
  useGame.setState({ mini: on });
  desktop?.setMini(on);
}

/**
 * Botão com seta: o ícone liga/desliga, a seta abre o menu (dispositivos, qualidade…).
 * As duas metades têm a mesma cor, com uma linha fina entre elas.
 */
function SplitButton({
  icon,
  label,
  tip,
  tone,
  onClick,
  disabled,
  testid,
  menuLabel,
  open,
  onMenu,
  menu,
}: {
  icon: IcoName;
  label: string;
  tip: ReactNode;
  tone: IconTone;
  onClick: () => void;
  disabled?: boolean;
  testid: string;
  menuLabel: string;
  open: boolean;
  onMenu: () => void;
  menu: ReactNode;
}) {
  return (
    <div className="relative flex shrink-0 items-stretch">
      <IconButton data-testid={testid} label={label} tip={tip} tone={tone} onClick={onClick} disabled={disabled} shape="left">
        <Ico name={icon} />
      </IconButton>
      <button
        type="button"
        aria-label={menuLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid={`${testid}-menu`}
        onClick={onMenu}
        className={cx('oi-has-tip relative grid w-6 place-items-center rounded-r-xl border-l border-black/25 transition-colors duration-150', ICON_TONE[open ? 'active' : tone])}
      >
        <Ico name="chevronUp" size={14} className={cx('transition-transform', open && 'rotate-180')} />
        <Tip>{menuLabel}</Tip>
      </button>
      {open ? menu : null}
    </div>
  );
}

// ---------- status ----------
export function StatusMenu({ onClose }: { onClose: () => void }) {
  const me = useGame(useShallow((s) => {
    const p = s.players[s.meId];
    return { status: p?.status, away: p?.away, customStatus: p?.customStatus };
  }));
  const current: TrackedStatus | null = me.status ? (me.away ? 'AWAY' : me.status) : null;
  const pick = (s: TrackedStatus) => {
    net.setStatus(s);
    onClose();
  };
  const row = (s: TrackedStatus, extra?: string) => (
    <button key={s} type="button" role="menuitemradio" aria-checked={current === s} data-testid={`status-${s}`} onClick={() => pick(s)} className={cx('block w-full rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/[0.07]', current === s && 'bg-white/[0.06]')}>
      <span className="flex items-center gap-3">
        <span className="grid w-[18px] place-items-center">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_COLOR[s] }} />
        </span>
        <span className="flex-1 text-[13px] font-medium">{STATUS_LABEL[s]}</span>
        {STATUS_KEYS[s] ? (
          <kbd className="font-sans text-[11px] text-muted">
            {MOD}
            {isMac ? '' : '+'}
            {STATUS_KEYS[s]}
          </kbd>
        ) : current === s ? (
          <Ico name="check" size={16} className="text-gold" />
        ) : null}
      </span>
      {extra ? <span className="mt-0.5 block pl-[30px] text-[11px] leading-snug text-muted">{extra}</span> : null}
    </button>
  );
  return (
    <Pop align="left" className="w-80" testid="status-menu" label={t('status.title', 'Status')}>
      <MHead>{t('status.title', 'Status')}</MHead>
      {row('AVAILABLE')}
      {row('BUSY')}
      {row('DND', t('status.dndHelp', 'Ninguém poderá falar com você. Use esta opção quando estiver em outra ligação.'))}
      {row('AWAY', t('status.awayHelp', 'Para quando sair do computador. Fica até você escolher outro status.'))}
      <MSep />
      <MItem
        icon={me.customStatus ? <Emo e={me.customStatus.emoji} size={18} /> : 'sliders'}
        onClick={() => {
          useGame.setState({ modal: { kind: 'customStatus' } });
          onClose();
        }}
        hint={me.customStatus ? t('status.customEdit', 'Clique para mudar ou limpar') : undefined}
      >
        {me.customStatus ? me.customStatus.text || t('status.customNoText', 'Status personalizado') : <EmoText text={t('status.customPlain', 'Definir um status personalizado…')} />}
      </MItem>
    </Pop>
  );
}

/** Você: boneco, nome e status (abre o menu de status). */
function MeCard({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const me = useGame(useShallow((s) => {
    const p = s.players[s.meId];
    return p ? { name: p.name, avatar: p.avatar, status: p.status, away: p.away, customStatus: p.customStatus } : null;
  }));
  if (!me) return null;
  const status: TrackedStatus = me.away ? 'AWAY' : me.status;
  return (
    <button
      type="button"
      data-testid="status-button"
      aria-haspopup="menu"
      aria-expanded={open}
      onClick={onToggle}
      title={STATUS_LABEL[status]}
      className={cx('flex max-w-[min(260px,100%)] items-center gap-2.5 rounded-2xl border bg-panel/95 p-1.5 text-left shadow-[0_10px_30px_rgba(0,0,0,0.45)] transition-colors lg:pr-3', open ? 'border-white/20' : 'border-white/[0.08] hover:border-white/20')}
    >
      <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/[0.06]">
        <span className="grid h-full w-full place-items-center overflow-hidden rounded-xl">
          <img src={avatarPortrait(me.avatar, 1)} alt="" className="pixel h-9" />
        </span>
        <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-[2.5px] ring-panel" style={{ background: STATUS_COLOR[status] }} />
      </span>
      {/* janela estreita: só o boneco com o status (o nome volta a partir de 1024 px) */}
      <span className="min-w-0 max-lg:hidden">
        <span className="block truncate text-[13px] font-semibold leading-tight">{me.name}</span>
        <span className="mt-0.5 flex items-center gap-1 text-xs text-muted">
          <span data-testid="status-label" className="shrink-0">
            {STATUS_LABEL[status]}
          </span>
          {me.customStatus ? (
            <span className="flex min-w-0 items-center gap-1 truncate">
              · <Emo e={me.customStatus.emoji} size={13} /> <span className="truncate">{me.customStatus.text}</span>
            </span>
          ) : null}
        </span>
      </span>
      <Ico name="chevronUp" size={14} className={cx('ml-0.5 text-muted transition-transform max-lg:hidden', open && 'rotate-180')} />
    </button>
  );
}

// ---------- menus dos botões de mídia ----------
function MicMenu({ onClose }: { onClose: () => void }) {
  const micId = useAv((s) => s.micId);
  const outId = useAv((s) => s.outId);
  const mics = useDevices('audioinput');
  const outs = useDevices('audiooutput');
  return (
    <Pop align="left" className="w-[300px]" testid="mic-menu" label={t('bar.micMenu', 'Microfone e som')}>
      <MHead>{t('settings.mic', 'Microfone')}</MHead>
      <DeviceList kind="audioinput" list={mics} value={micId} testid="mic-devices" />
      {outs.length ? (
        <>
          <MSep />
          <MHead>{t('settings.out', 'Saída de som')}</MHead>
          <DeviceList kind="audiooutput" list={outs} value={outId} testid="out-devices" />
        </>
      ) : null}
      <MSep />
      <div className="px-2.5 pb-2 pt-1">
        <div className="mb-1.5 flex items-center justify-between text-xs text-muted">
          <span>{t('bar.voiceFilter', 'Filtro de voz (sempre ligado)')}</span>
        </div>
        <MicFilterPicker full />
      </div>
      <MSep />
      <MItem
        icon="settings"
        onClick={() => {
          onClose();
          openSettings('audio');
        }}
        testid="open-audio-settings"
      >
        {t('bar.audioSettings', 'Configurações de áudio')}
      </MItem>
    </Pop>
  );
}

function CamMenu({ onClose }: { onClose: () => void }) {
  const camId = useAv((s) => s.camId);
  const hd = useAv((s) => s.hd);
  const cams = useDevices('videoinput');
  return (
    <Pop align="left" className="w-[300px]" testid="cam-menu" label={t('bar.camMenu', 'Câmera')}>
      <MHead>{t('settings.cam', 'Câmera')}</MHead>
      <DeviceList kind="videoinput" list={cams} value={camId} testid="cam-devices" />
      <MSep />
      <MToggle icon="sparkles" label={t('settings.hdShort', 'Vídeo em HD')} hint={t('settings.hdHint', 'Mais nítido, usa mais internet')} checked={hd} onChange={(v) => void av.setPrefs({ hd: v })} testid="cam-hd" />
      <MSep />
      <MItem
        icon="settings"
        onClick={() => {
          onClose();
          openSettings('video');
        }}
        testid="open-video-settings"
      >
        {t('bar.videoSettings', 'Configurações de vídeo')}
      </MItem>
    </Pop>
  );
}

function ScreenMenu({ onClose }: { onClose: () => void }) {
  return (
    <Pop align="left" className="w-[300px]" testid="screen-menu" label={t('bar.screenMenu', 'Compartilhamento de tela')}>
      <MHead>{t('bar.screenMenu', 'Compartilhamento de tela')}</MHead>
      <div className="px-2.5 pb-2 pt-1">
        <ScreenQualityPicker full />
      </div>
      <p className="px-2.5 pb-2 text-[11px] leading-snug text-muted">{t('bar.screenSound', 'O som vai junto: de uma janela, só o som dela; da tela inteira, o som do computador.')}</p>
      <MSep />
      <MItem
        icon="settings"
        onClick={() => {
          onClose();
          openSettings('screen');
        }}
      >
        {t('bar.screenSettings', 'Configurações da tela')}
      </MItem>
    </Pop>
  );
}

// ---------- barra inferior ----------
export function BottomBar() {
  const nav = useNavigate();
  const { mic, cam, screen, conn, blocked } = useAv(useShallow((s) => ({ mic: s.mic, cam: s.cam, screen: s.screen, conn: s.conn, blocked: s.blocked })));
  // só o que a barra mostra (andar pelo mapa não redesenha a barra)
  const me = useGame(useShallow((s) => {
    const p = s.players[s.meId];
    return p ? { id: p.id, status: p.status, away: p.away, hand: p.hand, deskId: p.deskId, role: p.role } : null;
  }));
  const panel = useGame((s) => s.panel);
  const unread = useGame((s) => s.unread);
  const simplified = useGame((s) => s.simplified);
  const mini = useGame((s) => s.mini && !s.miniExt);
  const minimap = useGame((s) => s.minimap);
  const canAdmin = useGame((s) => s.canAdmin);
  const channels = useGame((s) => s.music.length);
  const listening = useGame((s) => s.music.some((c) => c.listeners.includes(s.meId)));
  const followingName = useGame((s) => (s.following ? (s.players[s.following]?.name ?? '') : null));
  const count = useGame((s) => Object.keys(s.players).length);
  const role = useSession((s) => s.me?.role);
  const [menu, setMenu] = useState<Menu | null>(null);
  const close = () => setMenu(null);
  const leftRef = useDismiss(menu === 'status', close);
  const centerRef = useDismiss(menu !== null && menu !== 'status', close);
  const set = useGame.setState;
  if (!me) return null;
  const status: TrackedStatus = me.away ? 'AWAY' : me.status;
  const dnd = me.status === 'DND';
  const toggle = (m: Menu) => setMenu(menu === m ? null : m);
  const run = (fn: () => void) => () => {
    fn();
    close();
  };

  if (mini) {
    return (
      <div className="absolute inset-x-0 bottom-0 z-40 flex items-center justify-center p-3">
        <div className={DOCK}>
          <IconButton label={mic ? t('bar.micOff', 'Desligar o microfone') : t('bar.micOn', 'Ligar o microfone')} tone={mic ? 'on' : 'off'} onClick={() => void av.setMic(!mic, true)} disabled={dnd}>
            <Ico name={mic ? 'mic' : 'micOff'} />
          </IconButton>
          <IconButton label={cam ? t('bar.camOff', 'Desligar a câmera') : t('bar.camOn', 'Ligar a câmera')} tone={cam ? 'on' : 'off'} onClick={() => void av.setCam(!cam)} disabled={dnd}>
            <Ico name={cam ? 'cam' : 'camOff'} />
          </IconButton>
          <Divider />
          <span className="flex items-center gap-2 px-2 text-xs text-muted">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_COLOR[status] }} />
            {STATUS_LABEL[status]}
          </span>
          <Divider />
          <IconButton label={t('bar.exitMini', 'Sair do Modo Mini')} onClick={() => setMiniMode(false)}>
            <Ico name="maximize" />
          </IconButton>
        </div>
      </div>
    );
  }

  const adminItems = canAdmin ? (
    <>
      <MItem icon="wrench" onClick={run(() => set({ modal: { kind: 'mapmaker' } }))}>
        {t('more.mapmaker', 'Mapmaker e Build Tool')}
      </MItem>
      <MItem icon="chart" testid="open-admin" onClick={run(() => set({ admin: 'painel' }))}>
        {t('more.admin', 'Painel do ADM')}
      </MItem>
    </>
  ) : isAdminRole(role) ? (
    <MItem icon="chart" testid="open-admin" onClick={run(() => set({ admin: 'painel' }))}>
      {t('more.admin', 'Painel do ADM')}
    </MItem>
  ) : null;

  const chips: ReactNode[] = [];
  if (followingName !== null)
    chips.push(
      <div key="follow" className="flex items-center gap-2 whitespace-nowrap rounded-full border border-gold/50 bg-panel/95 py-1 pl-3 pr-1 text-xs shadow-lg">
        <Ico name="flag" size={14} className="text-gold" />
        {t('bar.following', 'Seguindo {{name}}', { name: followingName })}
        <button type="button" className="rounded-full px-2 py-0.5 font-medium text-gold hover:bg-gold/15" onClick={() => set({ following: null })}>
          {t('bar.stopFollow', 'parar')}
        </button>
      </div>,
    );
  if (blocked)
    chips.push(
      <button key="blocked" type="button" onClick={() => void av.unblock()} className="flex items-center gap-2 whitespace-nowrap rounded-full bg-gold px-3.5 py-1.5 text-xs font-semibold text-ink shadow-lg hover:bg-gold-soft">
        <Ico name="volume" size={15} /> {t('bar.unblock', 'Clique para ativar o som')}
      </button>,
    );
  if (conn === 'error' || conn === 'connecting')
    chips.push(
      <div key="conn" className="flex items-center gap-2 whitespace-nowrap rounded-full border border-amber-400/40 bg-panel/95 px-3 py-1 text-xs text-amber-200 shadow-lg" role="status">
        {conn === 'error' ? <Ico name="signal" size={14} /> : <Spinner className="h-3 w-3 border-amber-300 border-t-transparent" />}
        {conn === 'error' ? t('bar.avError', 'áudio/vídeo indisponível, tentando de novo…') : t('bar.avConnecting', 'conectando áudio/vídeo…')}
      </div>,
    );

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-40 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-3 p-3" data-testid="bottombar">
      {/* esquerda: você e o seu status */}
      <div ref={leftRef} className="pointer-events-auto relative min-w-0 justify-self-start">
        <MeCard open={menu === 'status'} onToggle={() => toggle('status')} />
        {menu === 'status' ? <StatusMenu onClose={close} /> : null}
      </div>

      {/* centro: mídia e ações */}
      <div ref={centerRef} className="pointer-events-auto relative">
        {chips.length ? <div className="pointer-events-auto absolute bottom-[calc(100%+10px)] left-1/2 flex -translate-x-1/2 flex-col items-center gap-1.5">{chips}</div> : null}
        <div className={DOCK} role="toolbar" aria-label={t('bar.title', 'Controles do escritório')}>
          <SplitButton
            icon={mic ? 'mic' : 'micOff'}
            testid="btn-mic"
            label={mic ? t('bar.micOff', 'Desligar o microfone') : t('bar.micOn', 'Ligar o microfone')}
            tip={
              <>
                {mic ? t('bar.micOff', 'Desligar o microfone') : t('bar.micOn', 'Ligar o microfone')} <Kbd k={MIC_KEY} />
              </>
            }
            tone={mic ? 'on' : 'off'}
            onClick={() => void av.setMic(!mic, true)}
            disabled={dnd}
            menuLabel={t('bar.micMenu', 'Microfone e som')}
            open={menu === 'mic'}
            onMenu={() => toggle('mic')}
            menu={<MicMenu onClose={close} />}
          />
          <SplitButton
            icon={cam ? 'cam' : 'camOff'}
            testid="btn-cam"
            label={cam ? t('bar.camOff', 'Desligar a câmera') : t('bar.camOn', 'Ligar a câmera')}
            tip={
              <>
                {cam ? t('bar.camOff', 'Desligar a câmera') : t('bar.camOn', 'Ligar a câmera')} <Kbd k={CAM_KEY} />
              </>
            }
            tone={cam ? 'on' : 'off'}
            onClick={() => void av.setCam(!cam)}
            disabled={dnd}
            menuLabel={t('bar.camMenu', 'Câmera')}
            open={menu === 'cam'}
            onMenu={() => toggle('cam')}
            menu={<CamMenu onClose={close} />}
          />
          <SplitButton
            icon={screen ? 'screenOff' : 'screen'}
            testid="btn-screen"
            label={screen ? t('bar.screenOff', 'Parar de compartilhar a tela') : t('bar.screenOn', 'Compartilhar a tela')}
            tip={screen ? t('bar.screenOff', 'Parar de compartilhar a tela') : t('bar.screenOn', 'Compartilhar a tela')}
            tone={screen ? 'live' : 'on'}
            onClick={() => void av.setScreen(!screen)}
            disabled={dnd}
            menuLabel={t('bar.screenMenu', 'Compartilhamento de tela')}
            open={menu === 'screen'}
            onMenu={() => toggle('screen')}
            menu={<ScreenMenu onClose={close} />}
          />
          <Divider />
          <IconButton data-testid="btn-hand" label={me.hand ? t('bar.handDown', 'Baixar a mão') : t('bar.handUp', 'Levantar a mão')} tone={me.hand ? 'live' : 'default'} aria-pressed={me.hand} onClick={() => net.send('hand', { raised: !me.hand })}>
            <Ico name="hand" />
          </IconButton>
          <div className="relative">
            <IconButton data-testid="btn-emotes" label={t('bar.emotes', 'Reações')} aria-haspopup="menu" aria-expanded={menu === 'emotes'} active={menu === 'emotes'} onClick={() => toggle('emotes')}>
              <Ico name="react" />
            </IconButton>
            {menu === 'emotes' ? (
              <Pop className="flex gap-0.5 p-1.5" testid="emotes-menu" label={t('bar.emotes', 'Reações')}>
                {EMOTES.map((e) => (
                  <button
                    key={e}
                    type="button"
                    role="menuitem"
                    aria-label={e}
                    className="grid h-10 w-10 place-items-center rounded-xl text-stone-100 transition-colors hover:bg-white/[0.08] hover:text-gold"
                    onClick={() => {
                      net.send('emote', { emoji: e });
                      close();
                    }}
                  >
                    <Emo e={e} size={22} />
                  </button>
                ))}
              </Pop>
            ) : null}
          </div>
          <Divider />
          <IconButton data-testid="btn-radio" label={t('bar.radio', 'Rádio do escritório')} tone={listening ? 'accent' : 'default'} onClick={() => set({ modal: { kind: 'radio' } })}>
            <Ico name="music" />
            {channels ? <span className="absolute right-0.5 top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-gold px-1 text-[10px] font-bold text-ink">{channels}</span> : null}
          </IconButton>
          {can(me.role, 'calendar.use') ? (
            <IconButton data-testid="btn-calendar" label={t('bar.calendar', 'Agenda')} onClick={() => set({ modal: { kind: 'calendar' } })}>
              <Ico name="calendar" />
            </IconButton>
          ) : null}
          <Divider />
          <div className="relative">
            <IconButton data-testid="btn-layout" label={t('bar.view', 'Visualização e layout dos vídeos')} aria-haspopup="menu" aria-expanded={menu === 'layout'} tone={menu === 'layout' ? 'active' : simplified ? 'accent' : 'default'} onClick={() => toggle('layout')}>
              <Ico name="view" />
            </IconButton>
            {menu === 'layout' ? (
              <Pop className="w-[340px]" testid="layout-menu" label={t('bar.view', 'Visualização e layout dos vídeos')}>
                <MHead>{t('layout.title', 'Layout dos vídeos')}</MHead>
                <LayoutPicker simplified={simplified} onDone={close} />
                <MSep />
                <MHead>{t('bar.viewOffice', 'Escritório')}</MHead>
                <MToggle icon="eye" testid="toggle-simplified" label={t('bar.simplifiedShort', 'Visualização Simplificada')} hint={t('bar.simplifiedHint', 'Só as pessoas, sem o mapa')} checked={simplified} onChange={(v) => set({ simplified: v })} />
                <MToggle icon="map" testid="toggle-minimap" label={t('bar.minimap', 'Mini-mapa')} checked={minimap} onChange={(v) => set({ minimap: v })} />
              </Pop>
            ) : null}
          </div>
          <IconButton data-testid="btn-mini" label={t('more.mini', 'Modo Mini')} tip={t('bar.miniTip', 'Modo Mini (só as câmeras, por cima dos outros apps)')} onClick={() => setMiniMode(true)}>
            <Ico name="mini" />
          </IconButton>
          <div className="relative">
            <IconButton data-testid="btn-more" label={t('bar.more', 'Mais opções')} aria-haspopup="menu" aria-expanded={menu === 'more'} active={menu === 'more'} onClick={() => toggle('more')}>
              <Ico name="more" />
            </IconButton>
            {menu === 'more' ? (
              <Pop align="right" className="w-72" testid="more-menu" label={t('bar.more', 'Mais opções')}>
                <MHead>{t('more.you', 'Você')}</MHead>
                <MItem icon="avatar" onClick={run(() => set({ modal: { kind: 'avatar' } }))}>
                  {t('more.avatar', 'Personalizar o avatar')}
                </MItem>
                {me.deskId ? (
                  <>
                    <MItem icon="sprout" onClick={run(() => set({ modal: { kind: 'myDesk' } }))}>
                      {t('more.myDesk', 'Minha mesa (recados e decoração)')}
                    </MItem>
                    <MItem
                      icon="desk"
                      onClick={run(() => {
                        const desk = mapDesks(useGame.getState().map!).find((d) => d.id === me.deskId);
                        if (desk) net.send('teleport', deskSeat(desk));
                      })}
                    >
                      {t('more.goDesk', 'Ir para a minha mesa')}
                    </MItem>
                  </>
                ) : null}
                <MItem icon="flag" onClick={run(() => net.send('lead'))} hint={t('more.leadHint', 'Quem aceitar anda junto com você')}>
                  {t('more.lead', 'Pedir que me sigam (liderar)')}
                </MItem>
                <MSep />
                <MItem icon="settings" testid="open-settings" onClick={run(() => openSettings('audio'))} hint={t('more.settingsHint', 'Áudio, vídeo, tela, escritório e conta')}>
                  {t('more.settingsShort', 'Configurações')}
                </MItem>
                {adminItems ? (
                  <>
                    <MSep />
                    <MHead>{t('more.adminHead', 'Administração')}</MHead>
                    {adminItems}
                  </>
                ) : null}
                <MSep />
                <MItem icon="door" danger onClick={run(() => nav('/'))}>
                  {t('more.leave', 'Sair do escritório')}
                </MItem>
              </Pop>
            ) : null}
          </div>
        </div>
      </div>

      {/* direita: painéis */}
      <div className={cx(DOCK, 'pointer-events-auto justify-self-end')}>
        <IconButton data-testid="btn-chat" label={t('bar.chat', 'Chat')} active={panel === 'chat'} aria-pressed={panel === 'chat'} onClick={() => set({ panel: panel === 'chat' ? null : 'chat', unread: 0 })}>
          <Ico name="chat" />
          {unread > 0 ? <span className="absolute right-0.5 top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white ring-2 ring-panel">{unread > 99 ? '99+' : unread}</span> : null}
        </IconButton>
        <IconButton data-testid="btn-people" label={t('bar.people', 'Participantes')} tip={t('bar.peopleN', 'Participantes ({{n}} online)', { n: count })} active={panel === 'people'} aria-pressed={panel === 'people'} onClick={() => set({ panel: panel === 'people' ? null : 'people' })} shape="wide">
          <span className="flex items-center gap-1.5">
            <Ico name="people" />
            <span className="text-xs font-semibold tabular-nums text-stone-300">{count}</span>
          </span>
        </IconButton>
      </div>
    </div>
  );
}
