// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import type { Track } from 'livekit-client';
import { ROLE_LABEL, STATUS_COLOR, STATUS_LABEL, deskSeat, mapDesks, type AvatarConfig, type ChatMessage, type PlayerState } from '@office-imp/shared';
import { Badge, CloseGlyph, IconButton, Input, Range, Tabs, cx } from '@office-imp/ui';
import { avatarPortrait } from '../game/art/avatar';
import { renderMini } from '../game/art/render';
import { bus } from '../game/bus';
import { net } from '../game/net';
import { useGame } from '../game/store';
import { api, errMsg } from '../lib/api';
import { t } from '../lib/i18n';
import { toast, useSession } from '../lib/session';
import { av, setVideoLayout, useAv, type PeerMedia, type VideoLayout } from './av';
import { fitTiles, pickTile, planStage } from './videoLayout';
import { Emo, Ico } from '../lib/icons';
import { LayoutPicker } from './kit';

export { BottomBar, StatusMenu } from './Dock';
export { LayoutPicker, MOD, STATUS_KEYS, isMac } from './kit';

// ---------- vídeo ----------
export function TrackView({ track, mirror, contain, bare, onAspect }: { track: Track; mirror?: boolean; contain?: boolean; bare?: boolean; onAspect?: (ratio: number) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const aspectCb = useRef(onAspect);
  aspectCb.current = onAspect;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    // proporção real do vídeo (a tela de um Mac é 16:10, não 16:9): o quadro se ajusta a ela, sem faixas pretas
    const report = () => {
      if (el.videoWidth && el.videoHeight) aspectCb.current?.(el.videoWidth / el.videoHeight);
    };
    el.addEventListener('loadedmetadata', report);
    el.addEventListener('resize', report);
    report();
    return () => {
      el.removeEventListener('loadedmetadata', report);
      el.removeEventListener('resize', report);
      track.detach(el);
    };
  }, [track]);
  return <video ref={ref} autoPlay playsInline muted className={cx('h-full w-full', !bare && 'bg-black', contain ? 'object-contain' : 'object-cover', mirror && '-scale-x-100')} />;
}

/** Maior retângulo com a proporção `ratio` que cabe em w×h. */
function containIn(w: number, h: number, ratio: number) {
  return w / h > ratio ? { w: Math.floor(h * ratio), h } : { w, h: Math.floor(w / ratio) };
}

interface TileProps {
  id: string;
  name: string;
  track: Track | null;
  kind: 'cam' | 'screen';
  mic?: boolean;
  speaking?: boolean;
  mirror?: boolean;
  big?: boolean;
  badge?: string;
  avatar?: string;
  peer?: PeerMedia;
  /** Tamanho exato (palco do Destaque, Lado a lado e Mosaico). */
  size?: { w: number; h: number };
  /** O que o clique faz; sem isto, amplia/fecha o vídeo. */
  onPick?: () => void;
  hint?: string;
}

const STRIP_W = 184;
const STRIP_H = 104;

function Tile({ id, name, track, kind, mic, speaking, mirror, big, badge, avatar, peer, size, onPick, hint }: TileProps) {
  const focus = useAv((s) => s.focus);
  const [menuAt, setMenuAt] = useState<DOMRect | null>(null);
  const [ratio, setRatio] = useState(16 / 9);
  const key = `${id}:${kind}`;
  // oculto só para você: o clique no quadro volta a mostrar
  const hidden = peer ? (kind === 'cam' ? peer.pref.hideCam && peer.camOn : peer.pref.hideScreen && peer.screenOn) : false;
  const silenced = peer ? (kind === 'cam' ? peer.pref.mute : peer.pref.smute && peer.screenAudio) : false;
  const onClick = () => {
    if (peer && hidden) av.setPeer(peer.id, kind === 'cam' ? { hideCam: false } : { hideScreen: false });
    else if (onPick) onPick();
    else useAv.setState({ focus: focus === key ? null : key });
  };
  // no palco, a tela compartilhada fica com a proporção real dela (sem faixas pretas); a câmera ocupa o quadro todo
  const box = size && kind === 'screen' && track ? containIn(size.w, size.h, ratio) : size;
  const width = box?.w ?? (big ? 640 : STRIP_W);
  const height = box?.h ?? (big ? 360 : STRIP_H);
  const tile = (
    <div
      data-testid={`tile-${key}`}
      onContextMenu={(e) => {
        if (!peer) return;
        e.preventDefault();
        setMenuAt(new DOMRect(e.clientX, e.clientY, 0, 0));
      }}
      data-speaking={speaking ? '' : undefined}
      className={cx(
        'group relative shrink-0 overflow-hidden rounded-xl',
        // no palco os vídeos flutuam sobre o mapa: sem moldura escura, só a sombra (e o verde de quem fala)
        size ? cx('pointer-events-auto shadow-[0_10px_30px_rgba(0,0,0,0.45)]', track ? 'bg-transparent' : 'bg-panel-2') : 'bg-panel-2 shadow-[0_6px_18px_rgba(0,0,0,0.35)]',
        size ? '' : big ? 'aspect-video w-full' : 'h-[104px] w-[184px]',
      )}
      style={box ? { width: box.w, height: box.h } : undefined}
    >
      <button type="button" onClick={onClick} className={cx('block h-full w-full', hint === '' && 'cursor-default')} aria-label={hidden ? t('video.showAgain', 'Clique para mostrar de novo') : (hint ?? t('video.expand', 'Clique para ampliar')) || name}>
        {track ? (
          <TrackView track={track} mirror={mirror} contain={kind === 'screen'} bare={Boolean(size)} onAspect={kind === 'screen' ? setRatio : undefined} />
        ) : hidden ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-2 pb-6 text-center text-[11px] leading-tight text-muted">
            <Ico name="eyeOff" size={20} />
            <span>{kind === 'cam' ? t('video.camHidden', 'Vídeo oculto para você') : t('video.screenHidden', 'Tela oculta para você')}</span>
          </div>
        ) : (
          <div className="grid h-full w-full place-items-center bg-gradient-to-b from-panel-3 to-panel-2">{avatar ? <img src={avatar} alt="" className={cx('pixel', height >= 240 ? 'h-32' : 'h-16')} /> : <span className="text-2xl text-muted">{name.slice(0, 1).toUpperCase()}</span>}</div>
        )}
      </button>
      {/* borda verde fina enquanto a pessoa fala (o som está saindo). Fica por cima da imagem: o anel
          desenhado no próprio quadro ficava escondido atrás do vídeo e só aparecia sem câmera */}
      <span aria-hidden="true" className={cx('pointer-events-none absolute inset-0 rounded-xl ring-inset transition-shadow duration-150', speaking ? 'ring-2 ring-ok' : 'ring-1 ring-white/[0.08]')} />
      <TileControls id={id} kind={kind} name={name} peer={peer} hidden={hidden} width={width} height={height} pinned={Boolean(menuAt)} menuAt={menuAt} setMenuAt={setMenuAt} />
      <span className="pointer-events-none absolute bottom-1.5 left-1.5 flex max-w-[calc(100%-12px)] items-center gap-1 rounded-md bg-black/65 px-1.5 py-0.5 text-[11px] font-medium text-white">
        {kind === 'screen' ? <Ico name="monitor" size={13} /> : mic === false ? <Ico name="micOff" size={13} className="text-red-400" /> : null}
        {silenced ? (
          <span title={t('video.silencedForYou', 'Silenciado para você')} className="text-muted">
            <Ico name="volumeOff" size={13} />
          </span>
        ) : null}
        <span className="truncate">{name}</span>
        {badge ? <span className="text-gold">{badge}</span> : null}
      </span>
    </div>
  );
  if (!size) return tile;
  // a célula do palco guarda o lugar (para o mosaico alinhar); o vídeo fica centralizado nela
  return (
    <div className="pointer-events-none flex shrink-0 items-center justify-center" style={{ width: size.w, height: size.h }}>
      {tile}
    </div>
  );
}

/**
 * Controles que aparecem no meio do vídeo com o mouse em cima: silenciar só para você, volume e
 * "mais" (ocultar, desligar para todos). No seu vídeo: microfone e câmera. Nada roda sem o mouse.
 */
function TileControls({
  id,
  kind,
  name,
  peer,
  hidden,
  width,
  height,
  pinned,
  menuAt,
  setMenuAt,
}: {
  id: string;
  kind: 'cam' | 'screen';
  name: string;
  peer?: PeerMedia;
  hidden: boolean;
  width: number;
  height: number;
  pinned: boolean;
  menuAt: DOMRect | null;
  setMenuAt: (r: DOMRect | null) => void;
}) {
  const mine = id === 'me';
  const compact = width < 260;
  const tiny = width < 150 || height < 70;
  if (tiny && !peer) return null;
  const wrap = (children: React.ReactNode) => (
    <div className={cx('pointer-events-none absolute inset-0 grid place-items-center bg-black/35 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100', pinned && 'opacity-100')}>
      <div
        className={cx('pointer-events-auto flex items-center rounded-xl bg-black/75 ring-1 ring-white/10 shadow-[0_6px_18px_rgba(0,0,0,0.45)]', compact ? 'gap-0.5 p-0.5' : 'gap-1 p-1')}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        data-testid={`tile-controls-${id}:${kind}`}
      >
        {children}
      </div>
    </div>
  );

  if (mine) return <MyTileControls kind={kind} wrap={wrap} />;
  if (!peer) return null;
  const p = peer.pref;
  const more = <PeerMenu peer={peer} kind={kind} at={menuAt} setAt={setMenuAt} small={compact} />;
  if (hidden) {
    return wrap(
      <>
        <IconButton small label={kind === 'cam' ? t('peer.showCam', 'Mostrar o vídeo') : t('peer.showScreen', 'Mostrar a tela')} onClick={() => av.setPeer(peer.id, kind === 'cam' ? { hideCam: false } : { hideScreen: false })}>
          <Ico name="eye" size={17} />
        </IconButton>
        {more}
      </>,
    );
  }
  if (tiny) return wrap(more);
  const sliderW = compact ? 64 : 104;
  if (kind === 'cam') {
    return wrap(
      <>
        <VolumeControl
          value={p.vol}
          muted={p.mute}
          name={name}
          label={t('peer.voiceVolOf', 'Volume da voz de {{name}}', { name })}
          testid={`tile-voice-${peer.id}`}
          sliderW={sliderW}
          showPct={!compact}
          onVol={(v) => av.setPeer(peer.id, { vol: v })}
          onMute={() => av.setPeer(peer.id, { mute: !p.mute, ...(p.mute && p.vol === 0 ? { vol: 1 } : {}) })}
        />
        {more}
      </>,
    );
  }
  return wrap(
    <>
      {peer.screenAudio ? (
        <VolumeControl
          value={p.svol}
          muted={p.smute}
          name={name}
          label={t('peer.screenVolOf', 'Volume do áudio da tela de {{name}}', { name })}
          testid={`tile-screen-${peer.id}`}
          sliderW={sliderW}
          showPct={!compact}
          onVol={(v) => av.setPeer(peer.id, { svol: v })}
          onMute={() => av.setPeer(peer.id, { smute: !p.smute, ...(p.smute && p.svol === 0 ? { svol: 1 } : {}) })}
        />
      ) : null}
      <IconButton small label={t('peer.hideScreen', 'Ocultar a tela para mim')} onClick={() => av.setPeer(peer.id, { hideScreen: true })}>
        <Ico name="eyeOff" size={17} />
      </IconButton>
      {more}
    </>,
  );
}

/** Silenciar só para você + barra de volume (dentro do vídeo e no menu da pessoa). */
function VolumeControl({ value, muted, label, testid, sliderW, showPct, onVol, onMute }: { value: number; muted: boolean; name: string; label: string; testid: string; sliderW: number; showPct?: boolean; onVol: (v: number) => void; onMute: () => void }) {
  const pct = muted ? 0 : Math.round(value * 100);
  const muteLabel = muted ? t('peer.unmuteMe', 'Voltar a ouvir') : t('peer.muteMe', 'Silenciar para mim');
  return (
    <>
      <IconButton small label={muteLabel} tone={muted ? 'off' : 'default'} aria-pressed={muted} onClick={onMute} data-testid={`${testid}-mute`}>
        <Ico name={muted || pct === 0 ? 'volumeOff' : pct < 50 ? 'volumeLow' : 'volume'} size={17} />
      </IconButton>
      <Range value={pct} onChange={(v) => onVol(v / 100)} aria-label={label} title={label} data-testid={`${testid}-vol`} style={{ width: sliderW }} className="mx-1" />
      {showPct ? <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-stone-300">{muted ? t('peer.muted', 'mudo') : `${pct}%`}</span> : null}
    </>
  );
}

/** No seu próprio vídeo: microfone e câmera (ou parar a tela). */
function MyTileControls({ kind, wrap }: { kind: 'cam' | 'screen'; wrap: (c: React.ReactNode) => React.ReactNode }) {
  const mic = useAv((s) => s.mic);
  const cam = useAv((s) => s.cam);
  const dnd = useGame((s) => s.players[s.meId]?.status === 'DND');
  if (kind === 'screen') {
    return wrap(
      <IconButton small tone="off" label={t('bar.screenOff', 'Parar de compartilhar a tela')} onClick={() => void av.setScreen(false)} data-testid="tile-me-stop-screen">
        <Ico name="screenOff" size={17} />
      </IconButton>,
    );
  }
  return wrap(
    <>
      <IconButton small tone={mic ? 'on' : 'off'} disabled={dnd} label={mic ? t('bar.micOff', 'Desligar o microfone') : t('bar.micOn', 'Ligar o microfone')} onClick={() => void av.setMic(!mic, true)} data-testid="tile-me-mic">
        <Ico name={mic ? 'mic' : 'micOff'} size={17} />
      </IconButton>
      <IconButton small tone={cam ? 'on' : 'off'} disabled={dnd} label={cam ? t('bar.camOff', 'Desligar a câmera') : t('bar.camOn', 'Ligar a câmera')} onClick={() => void av.setCam(!cam)} data-testid="tile-me-cam">
        <Ico name={cam ? 'cam' : 'camOff'} size={17} />
      </IconButton>
    </>,
  );
}

/** Botão "⋯" no vídeo de outra pessoa: abre o menu completo (ocultar, desligar para todos). */
function PeerMenu({ peer, kind, at, setAt, small }: { peer: PeerMedia; kind: 'cam' | 'screen'; at: DOMRect | null; setAt: (r: DOMRect | null) => void; small?: boolean }) {
  const btn = useRef<HTMLButtonElement>(null);
  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    setAt(at ? null : (btn.current?.getBoundingClientRect() ?? null));
  };
  const label = kind === 'cam' ? t('peer.menuCam', 'Áudio e vídeo de {{name}}', { name: peer.name }) : t('peer.menuScreen', 'Tela de {{name}}', { name: peer.name });
  return (
    <>
      <IconButton ref={btn} small label={label} tip={small ? false : t('peer.moreOptions', 'Mais opções')} aria-haspopup="menu" aria-expanded={Boolean(at)} active={Boolean(at)} onClick={toggle} data-testid={`peer-menu-${peer.id}:${kind}`}>
        <Ico name="more" size={17} />
      </IconButton>
      {at ? createPortal(<PeerPopover id={peer.id} kind={kind} at={at} trigger={btn.current} onClose={() => setAt(null)} />, document.body) : null}
    </>
  );
}

function PeerPopover({ id, kind, at, trigger, onClose }: { id: string; kind: 'cam' | 'screen'; at: DOMRect; trigger: HTMLElement | null; onClose: () => void }) {
  const peer = useAv((s) => s.peers.find((x) => x.id === id));
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.left, top: at.bottom + 6 });

  // abre abaixo do botão; se não couber, acima — sempre dentro da janela
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.min(Math.max(8, at.right - w), window.innerWidth - w - 8);
    const below = at.bottom + 6;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, at.top - h - 6) : below;
    setPos({ left, top });
  }, [at]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const el = e.target as Node;
      // o próprio botão "⋯" fecha pelo clique dele
      if (ref.current && !ref.current.contains(el) && !trigger?.contains(el)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key);
    };
  }, [onClose, trigger]);

  // a pessoa saiu da conversa: fecha
  useEffect(() => {
    if (!peer) onClose();
  }, [peer, onClose]);
  if (!peer) return null;

  const p = peer.pref;
  const forAll = (what: 'mic' | 'cam' | 'screen') => {
    av.muteForAll(peer.id, what);
    onClose();
  };
  const row = 'group flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent';
  const head = 'px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted';
  const icon = (n: Parameters<typeof Ico>[0]['name'], danger?: boolean) => (
    <span className={cx('grid w-[18px] place-items-center', danger ? 'text-red-300' : 'text-muted group-hover:text-stone-100')}>
      <Ico name={n} size={18} />
    </span>
  );
  const volume = (value: number, muted: boolean, onVol: (v: number) => void, onMute: () => void, label: string, testid: string) => (
    <div className="px-2.5 py-1.5">
      <div className="mb-1 flex items-center justify-between text-xs text-muted">
        <span>{label}</span>
        <span className="tabular-nums">{muted ? t('peer.muted', 'mudo') : `${Math.round(value * 100)}%`}</span>
      </div>
      <div className="flex items-center gap-2">
        <IconButton small tip={false} title={muted ? t('peer.unmuteMe', 'Voltar a ouvir') : t('peer.muteMe', 'Silenciar para mim')} label={muted ? t('peer.unmuteMe', 'Voltar a ouvir') : t('peer.muteMe', 'Silenciar para mim')} tone={muted ? 'off' : 'default'} onClick={onMute} data-testid={`${testid}-mute`}>
          <Ico name={muted ? 'volumeOff' : value < 0.5 ? 'volumeLow' : 'volume'} size={17} />
        </IconButton>
        <Range value={muted ? 0 : Math.round(value * 100)} onChange={(v) => onVol(v / 100)} className="w-full" aria-label={label} data-testid={`${testid}-vol`} />
      </div>
    </div>
  );

  return (
    <div ref={ref} role="menu" className="oi-pop fixed z-50 w-72 rounded-2xl border border-white/[0.08] bg-panel p-1.5 text-stone-100 shadow-[0_18px_48px_rgba(0,0,0,0.6)]" style={pos} data-testid={`peer-popover-${id}:${kind}`} onClick={(e) => e.stopPropagation()}>
      <div className="truncate px-2.5 pb-0.5 pt-1.5 text-sm font-semibold">{kind === 'cam' ? peer.name : t('peer.screenOf', 'Tela de {{name}}', { name: peer.name })}</div>
      <div className={head}>{t('peer.forMe', 'Só para você')}</div>
      {kind === 'cam' ? (
        <>
          {volume(p.vol, p.mute, (v) => av.setPeer(id, { vol: v }), () => av.setPeer(id, { mute: !p.mute, ...(p.mute && p.vol === 0 ? { vol: 1 } : {}) }), t('peer.voiceVol', 'Volume da voz'), 'peer-voice')}
          <button type="button" className={row} disabled={!peer.camOn} onClick={() => av.setPeer(id, { hideCam: !p.hideCam })} data-testid="peer-hide-cam">
            {icon(p.hideCam ? 'eye' : 'eyeOff')}
            {p.hideCam ? t('peer.showCam', 'Mostrar o vídeo') : t('peer.hideCam', 'Ocultar o vídeo para mim')}
          </button>
        </>
      ) : (
        <>
          {peer.screenAudio ? volume(p.svol, p.smute, (v) => av.setPeer(id, { svol: v }), () => av.setPeer(id, { smute: !p.smute, ...(p.smute && p.svol === 0 ? { svol: 1 } : {}) }), t('peer.screenVol', 'Volume do áudio da tela'), 'peer-screen') : <div className="px-2.5 py-1.5 text-xs text-muted">{t('peer.noScreenAudio', 'Esta tela está sendo compartilhada sem áudio.')}</div>}
          <button type="button" className={row} onClick={() => av.setPeer(id, { hideScreen: !p.hideScreen })} data-testid="peer-hide-screen">
            {icon(p.hideScreen ? 'eye' : 'eyeOff')}
            {p.hideScreen ? t('peer.showScreen', 'Mostrar a tela') : t('peer.hideScreen', 'Ocultar a tela para mim')}
          </button>
        </>
      )}
      <div className="mx-1 my-1.5 h-px bg-white/[0.07]" />
      <div className={head}>{t('peer.forAll', 'Para todos na conversa')}</div>
      {kind === 'cam' ? (
        <>
          <button type="button" className={cx(row, 'text-red-300 hover:bg-danger/15')} disabled={!peer.live || !peer.mic || peer.spotlight} onClick={() => forAll('mic')} data-testid="peer-mute-all">
            {icon('micOff', true)}
            {t('peer.muteAll', 'Desligar o microfone para todos')}
          </button>
          <button type="button" className={cx(row, 'text-red-300 hover:bg-danger/15')} disabled={!peer.live || !peer.camOn || peer.spotlight} onClick={() => forAll('cam')} data-testid="peer-cam-all">
            {icon('camOff', true)}
            {t('peer.camAll', 'Desligar a câmera para todos')}
          </button>
        </>
      ) : (
        <button type="button" className={cx(row, 'text-red-300 hover:bg-danger/15')} disabled={!peer.live || !peer.screenOn || peer.spotlight} onClick={() => forAll('screen')} data-testid="peer-screen-all">
          {icon('screenOff', true)}
          {t('peer.screenAll', 'Parar o compartilhamento para todos')}
        </button>
      )}
      <div className="px-2.5 pb-1.5 pt-1 text-[11px] leading-snug text-muted">{peer.spotlight ? t('peer.spotlightHint', 'Quem está no palco só pode ser desligado por quem está na mesma conversa.') : t('peer.forAllHint', 'Só a própria pessoa consegue religar. Ela recebe um aviso com o seu nome.')}</div>
    </div>
  );
}

type TileEntry = Omit<TileProps, 'size' | 'onPick' | 'hint' | 'big'> & { key: string };

/** Retratos (boneco) de quem está no escritório; só refaz quando o visual de alguém muda, não quando anda. */
function usePortraits(scale: number): Record<string, string> {
  const avatars = useGame(
    useShallow((s) => {
      const out: Record<string, AvatarConfig> = {};
      for (const p of Object.values(s.players)) out[p.id] = p.avatar;
      return out;
    }),
  );
  return useMemo(() => {
    const out: Record<string, string> = {};
    for (const [id, a] of Object.entries(avatars)) out[id] = avatarPortrait(a, scale);
    return out;
  }, [avatars, scale]);
}

/**
 * Vídeos de quem está conectado com você, no layout escolhido (como no Google Meet):
 * só a faixa em cima do mapa, Destaque (um grande), Lado a lado (dois grandes) ou Mosaico (todos iguais).
 * Na Visualização Simplificada o palco ocupa a tela inteira.
 */
export function VideoBar() {
  const { peers, localCam, localScreen, focus, focus2, layout, cam, mic, conn, meSpeaking } = useAv(
    useShallow((s) => ({ peers: s.peers, localCam: s.localCam, localScreen: s.localScreen, focus: s.focus, focus2: s.focus2, layout: s.layout, cam: s.cam, mic: s.mic, conn: s.conn, meSpeaking: s.meSpeaking })),
  );
  const simplified = useGame((s) => s.simplified || (s.mini && !s.miniExt));
  const mini = useGame((s) => s.mini && !s.miniExt);
  const meId = useGame((s) => s.meId);
  const hasMe = useGame((s) => Boolean(s.players[s.meId]));
  // janela escondida (Modo Mini do app desktop): os vídeos ficam só na janela mini, sem uma segunda cópia
  // tocando aqui atrás (e sem pedir ao servidor a qualidade dos quadros grandes desta janela)
  const winHidden = useGame((s) => s.winHidden);
  const portraits = usePortraits(2);
  if (winHidden) return null;

  const entries: TileEntry[] = [];
  const showSelf = cam || simplified || peers.length > 0;
  if (showSelf && hasMe) entries.push({ key: 'me:cam', id: 'me', name: t('video.you', 'Você'), track: localCam, kind: 'cam', mic, speaking: mic && meSpeaking, mirror: true, avatar: portraits[meId] });
  if (localScreen) entries.push({ key: 'me:screen', id: 'me', name: t('video.yourScreen', 'Sua tela'), track: localScreen, kind: 'screen' });
  for (const p of peers) {
    if (p.screenOn) entries.push({ key: `${p.id}:screen`, id: p.id, name: p.name, track: p.screen, kind: 'screen', peer: p });
    entries.push({ key: `${p.id}:cam`, id: p.id, name: p.name, track: p.cam, kind: 'cam', mic: p.mic, speaking: p.speaking, badge: p.spotlight ? '★' : undefined, avatar: portraits[p.id], peer: p });
  }
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const tile = (key: string, extra: Partial<TileProps> = {}) => {
    const { key: k, ...e } = byKey.get(key)!;
    return <Tile key={k} {...e} {...extra} />;
  };

  // Modo Mini do navegador: uma coluna, como sempre foi
  if (mini) {
    return (
      <div className="absolute inset-0 z-20 overflow-auto bg-ink p-4 pb-24" data-testid="simplified">
        {entries.length ? <div className="mx-auto grid max-w-6xl gap-3">{entries.map((e) => tile(e.key, { big: true }))}</div> : <Empty conn={conn} />}
      </div>
    );
  }

  const plan = planStage(entries, layout, focus, focus2, simplified);
  const pick = (key: string) => () => useAv.setState(pickTile(plan.mode, key, focus, plan.main));
  const strip = plan.strip.map((k) => tile(k, plan.mode === 'bar' ? {} : { onPick: pick(k), hint: t('video.toStage', 'Clique para colocar em destaque') }));

  if (plan.mode === 'bar') {
    return (
      <div className="pointer-events-none absolute left-1/2 top-3 z-20 flex max-w-[calc(100vw-520px)] -translate-x-1/2 gap-2 overflow-x-auto pb-1" data-testid="videobar">
        <div className="pointer-events-auto flex gap-2">{strip}</div>
      </div>
    );
  }

  return (
    <>
      {!simplified && strip.length ? (
        <div className="pointer-events-none absolute left-1/2 top-3 z-20 flex max-w-[calc(100vw-520px)] -translate-x-1/2 gap-2 overflow-x-auto pb-1" data-testid="videobar">
          <div className="pointer-events-auto flex gap-2">{strip}</div>
        </div>
      ) : null}
      <Stage
        mode={plan.mode}
        simplified={simplified}
        topStrip={!simplified && strip.length > 0}
        strip={simplified ? strip : []}
        count={plan.main.length}
        render={(size) =>
          plan.main.map((k) =>
            tile(k, {
              size,
              // no Mosaico e no Lado a lado, clicar num vídeo abre ele em Destaque; no Destaque, não faz nada
              ...(plan.mode === 'spotlight' ? { onPick: () => {}, hint: '' } : { onPick: () => useAv.setState({ layout: 'spotlight', focus: k, focus2: null }), hint: t('video.toSpotlight', 'Clique para ver em destaque') }),
            }),
          )
        }
        empty={entries.length ? null : <Empty conn={conn} />}
      />
    </>
  );
}

function Empty({ conn }: { conn: string }) {
  return (
    <div className="grid h-full place-items-center">
      <div className="flex flex-col items-center gap-3 text-center text-sm text-muted">
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-white/[0.05] text-stone-300">
          <Ico name={conn === 'off' ? 'bell' : 'people'} size={26} />
        </span>
        {conn === 'off' ? t('video.dndEmpty', 'Você está em “Não incomodar”.') : t('video.alone', 'Ninguém por perto. Chegue perto de alguém para conversar.')}
      </div>
    </div>
  );
}

const GAP = 12;

/** Palco dos vídeos grandes: calcula o maior tamanho 16:9 em que todos cabem. */
function Stage({ mode, simplified, topStrip, strip, count, render, empty }: { mode: VideoLayout; simplified: boolean; topStrip: boolean; strip: React.ReactNode[]; count: number; render: (size: { w: number; h: number }) => React.ReactNode; empty: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [full, setFull] = useState(false);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const measure = () => setBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const fit = fitTiles(box.w, box.h, count, GAP, mode === 'side' ? 2 : undefined);
  return (
    <div
      ref={root}
      data-testid="video-stage"
      data-layout={mode}
      className={cx(
        // fora da Visualização Simplificada o palco é transparente: os vídeos flutuam sobre o mapa e o
        // espaço vazio entre eles continua sendo o mapa (dá para clicar e andar)
        'absolute z-30 flex flex-col gap-2',
        simplified || full ? 'inset-0 bg-ink p-4 pb-24' : cx('pointer-events-none inset-x-6 bottom-24', topStrip ? 'top-32' : 'top-3'),
      )}
    >
      <div className="flex shrink-0 items-center gap-2">
        {strip.length ? <div className="pointer-events-auto flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1">{strip}</div> : <div className="flex-1" />}
        <div className="pointer-events-auto flex shrink-0 items-center gap-1 rounded-xl border border-white/[0.08] bg-panel/95 p-1 shadow-[0_8px_24px_rgba(0,0,0,0.45)]" data-testid="stage-toolbar">
          <LayoutPicker simplified={simplified} compact />
          <span className="mx-0.5 h-5 w-px bg-white/10" aria-hidden="true" />
          <IconButton
            small
            tipSide="bottom"
            data-testid="stage-fullscreen"
            label={full ? t('video.exitFullscreen', 'Sair da tela cheia') : t('video.fullscreen', 'Tela cheia')}
            onClick={() => void (full ? document.exitFullscreen?.() : root.current?.requestFullscreen?.())}
          >
            <Ico name={full ? 'minimize' : 'maximize'} size={16} />
          </IconButton>
          {simplified ? null : (
            <IconButton small tipSide="bottom" data-testid="stage-close" label={t('video.closeStage', 'Fechar (voltar para a faixa)')} onClick={() => setVideoLayout('bar')}>
              <Ico name="close" size={16} />
            </IconButton>
          )}
        </div>
      </div>
      <div ref={area} className="min-h-0 flex-1">
        {empty ?? (
          <div className="flex h-full flex-wrap content-center items-center justify-center" style={{ gap: GAP }}>
            {fit.w > 0 ? render({ w: fit.w, h: fit.h }) : null}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- mini-mapa ----------
export function MiniMap() {
  const map = useGame((s) => s.map);
  const mapRev = useGame((s) => s.mapRev);
  const show = useGame((s) => s.minimap && !s.simplified && !(s.mini && !s.miniExt) && !s.winHidden);
  const ref = useRef<HTMLCanvasElement>(null);
  const px = map ? Math.max(1, Math.min(4, Math.floor(232 / map.width))) : 2;
  const base = useMemo(() => (map ? renderMini(map, px) : null), [mapRev, px]);

  useEffect(() => {
    if (!show || !base) return;
    const draw = () => {
      // aba ou janela em segundo plano: não desenha à toa
      if (document.hidden) return;
      const c = ref.current;
      if (!c) return;
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(base, 0, 0);
      const g = useGame.getState();
      for (const p of Object.values(g.players)) {
        ctx.fillStyle = p.id === g.meId ? '#d7b870' : STATUS_COLOR[p.away ? 'AWAY' : p.status];
        const r = p.id === g.meId ? Math.max(3, px) : Math.max(2, px * 0.8);
        ctx.beginPath();
        ctx.arc(p.x * px + px / 2, p.y * px + px / 2, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0b0b0d';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    };
    draw();
    const id = window.setInterval(draw, 400);
    return () => clearInterval(id);
  }, [show, base, px]);

  if (!show || !map || !base) return null;
  return (
    <div className="absolute right-3 top-3 z-20 overflow-hidden rounded-xl border border-white/[0.08] bg-panel/90 p-1 shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
      <canvas
        ref={ref}
        width={base.width}
        height={base.height}
        data-testid="minimap"
        className="block cursor-pointer rounded-lg"
        title={t('minimap.hint', 'Clique para ir até o ponto')}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          bus.emit('goto', { x: Math.floor(((e.clientX - r.left) / r.width) * map.width), y: Math.floor(((e.clientY - r.top) / r.height) * map.height) });
        }}
      />
    </div>
  );
}

// ---------- painel lateral: chat e participantes ----------
export function SidePanel() {
  const panel = useGame((s) => s.panel);
  const hide = useGame((s) => s.mini && !s.miniExt);
  if (!panel || hide) return null;
  return (
    <aside className="oi-pop absolute bottom-20 right-3 top-3 z-30 flex w-80 flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-panel shadow-[0_18px_48px_rgba(0,0,0,0.55)]" data-testid={`panel-${panel}`}>
      <div className="flex items-center justify-between border-b border-white/[0.06] py-2 pl-4 pr-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-gold">
          <Ico name={panel === 'chat' ? 'chat' : 'people'} size={16} />
          {panel === 'chat' ? t('chat.title', 'Chat') : t('people.title', 'Participantes')}
        </h2>
        <button type="button" aria-label={t('app.close', 'Fechar')} title={t('app.close', 'Fechar')} className="grid h-8 w-8 place-items-center rounded-lg text-muted transition-colors hover:bg-white/[0.08] hover:text-stone-100" onClick={() => useGame.setState({ panel: null })}>
          <CloseGlyph />
        </button>
      </div>
      {panel === 'chat' ? <ChatPanel /> : <PeoplePanel />}
    </aside>
  );
}

function ChatPanel() {
  const chat = useGame((s) => s.chat);
  const tab = useGame((s) => s.chatTab);
  const dmWith = useGame((s) => s.dmWith);
  const meId = useGame((s) => s.meId);
  const names = useGame(
    useShallow((s) => {
      const out: Record<string, string> = {};
      for (const p of Object.values(s.players)) out[p.id] = p.name;
      return out;
    }),
  );
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const others = Object.entries(names)
    .filter(([id]) => id !== meId)
    .map(([id, name]) => ({ id, name }));
  const list = chat.filter((m: ChatMessage) => (tab === 'dm' ? m.scope === 'dm' && (!dmWith || m.fromId === dmWith || m.toId === dmWith) : m.scope === tab));

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
    useGame.setState({ unread: 0 });
  }, [list.length, tab]);

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    const msg = text.trim();
    if (!msg) return;
    if (tab === 'dm') {
      if (!dmWith) return toast(t('chat.pickPerson', 'Escolha com quem você quer falar.'), 'info');
      net.send('chat', { scope: 'dm', to: dmWith, text: msg });
    } else net.send('chat', { scope: tab, text: msg });
    setText('');
  };

  return (
    <>
      <div className="px-2 pt-1">
        <Tabs
          tabs={[
            { id: 'near', label: t('chat.near', 'Perto de mim') },
            { id: 'all', label: t('chat.all', 'Todos') },
            { id: 'dm', label: t('chat.dm', 'Direta') },
          ]}
          value={tab}
          onChange={(v) => useGame.setState({ chatTab: v })}
        />
      </div>
      {tab === 'dm' ? (
        <div className="border-b border-white/[0.06] p-2">
          <select aria-label={t('chat.with', 'Conversar com')} value={dmWith ?? ''} onChange={(e) => useGame.setState({ dmWith: e.target.value || null })} className="w-full rounded-lg border border-line bg-panel-2 px-2 py-1.5 text-sm">
            <option value="">{t('chat.pick', 'Escolha uma pessoa…')}</option>
            {others.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 space-y-2 overflow-auto p-3 text-sm" data-testid="chat-list">
        {list.length === 0 ? (
          <div className="flex flex-col items-center gap-2 pt-8 text-center text-xs text-muted">
            <Ico name="chat" size={22} className="text-stone-500" />
            {tab === 'near' ? t('chat.emptyNear', 'Mensagens para quem está no seu raio ou na mesma sala.') : t('chat.empty', 'Nenhuma mensagem ainda.')}
          </div>
        ) : null}
        {list.map((m) => (
          <div key={m.id} className={cx('max-w-[92%] rounded-xl px-3 py-1.5', m.fromId === meId ? 'ml-auto bg-gold/15' : 'bg-white/[0.06]')}>
            <div className="flex items-baseline justify-between gap-3 text-[10px] text-muted">
              <span className="font-semibold text-gold-soft">
                {m.fromId === meId ? t('chat.me', 'Você') : m.fromName}
                {m.scope === 'dm' && m.fromId === meId && m.toId ? ` → ${names[m.toId] ?? ''}` : ''}
              </span>
              <span>{new Date(m.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <p className="whitespace-pre-wrap break-words">{m.text}</p>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <form onSubmit={send} className="flex items-center gap-1.5 border-t border-white/[0.06] p-2">
        <Input data-testid="chat-input" value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder={t('chat.placeholder', 'Escreva uma mensagem…')} />
        <button type="submit" aria-label={t('chat.send', 'Enviar')} title={t('chat.send', 'Enviar')} disabled={!text.trim()} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-gold text-ink transition-colors hover:bg-gold-soft disabled:bg-white/[0.08] disabled:text-muted">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z" />
            <path d="m21.854 2.147-10.94 10.939" />
          </svg>
        </button>
      </form>
    </>
  );
}

interface Member {
  id: string;
  name: string;
  role: PlayerState['role'];
}

/** Botãozinho de ação nas linhas de participantes. */
function RowAction({ label, icon, onClick }: { label: string; icon: Parameters<typeof Ico>[0]['name']; onClick: () => void }) {
  return (
    <IconButton small tip={false} title={label} label={label} onClick={onClick} className="text-muted hover:text-white">
      <Ico name={icon} size={16} />
    </IconButton>
  );
}

function PeoplePanel() {
  const players = useGame((s) => s.players);
  const meId = useGame((s) => s.meId);
  const office = useGame((s) => s.office);
  const desks = useGame((s) => s.desks);
  const map = useGame((s) => s.map);
  const [members, setMembers] = useState<Member[]>([]);
  const [q, setQ] = useState('');
  const isGuest = useSession((s) => s.me?.kind === 'guest');

  useEffect(() => {
    if (!office || isGuest) return;
    api
      .get<Member[]>(`/api/offices/${office.id}/members`)
      .then(setMembers)
      .catch((e) => console.warn(errMsg(e)));
  }, [office?.id, isGuest]);

  const online = Object.values(players)
    .filter((p) => p.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const offline = members.filter((m) => !players[m.id] && m.name.toLowerCase().includes(q.toLowerCase()));
  const goDesk = (userId: string) => {
    const d = desks.find((x) => x.userId === userId);
    const obj = d && map ? mapDesks(map).find((o) => o.id === d.id) : null;
    if (obj) net.send('teleport', deskSeat(obj));
    else toast(t('people.noDesk', 'Esta pessoa ainda não tem mesa.'), 'info');
  };

  return (
    <div className="min-h-0 flex-1 overflow-auto p-2">
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('people.search', 'Buscar…')} className="mb-2" />
      <p className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted">{t('people.online', 'Online ({{n}})', { n: online.length })}</p>
      {online.map((p) => {
        const area = p.areaId ? map?.areas.find((a) => a.id === p.areaId)?.name : null;
        const st = p.away ? 'AWAY' : p.status;
        return (
          <div key={p.id} className="group flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-white/[0.05]" data-testid={`person-${p.name}`}>
            <span className="relative grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-lg bg-white/[0.06]" title={STATUS_LABEL[st]}>
              <img src={avatarPortrait(p.avatar, 1)} alt="" className="pixel h-7" />
              <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-2 ring-panel" style={{ background: STATUS_COLOR[st] }} />
            </span>
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => useGame.setState({ modal: { kind: 'profile', playerId: p.id } })}>
              <span className="flex items-center gap-1 truncate text-[13px]">
                <span className="truncate">{p.name}</span> {p.id === meId ? <span className="text-muted">({t('people.you', 'você')})</span> : null} {p.hand ? <Ico name="hand" size={14} className="text-gold" /> : null}
                {p.weak ? (
                  <span title={t('people.weak', 'Conexão instável: reconectando')} className="ml-1 flex items-center gap-0.5 text-[11px] text-amber-300">
                    <Ico name="signal" size={12} /> {t('people.weakShort', 'reconectando')}
                  </span>
                ) : null}
              </span>
              <span className="block truncate text-[11px] text-muted">
                {ROLE_LABEL[p.role]} · {area ?? t('people.openArea', 'área aberta')}
                {p.customStatus ? (
                  <>
                    {' · '}
                    <Emo e={p.customStatus.emoji} size={12} /> {p.customStatus.text}
                  </>
                ) : null}
              </span>
            </button>
            {p.id !== meId ? (
              <span className="flex shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                <RowAction label={t('people.wave', 'Acenar')} icon="wave" onClick={() => net.wave(p.id)} />
                <RowAction label={t('people.message', 'Mensagem')} icon="chat" onClick={() => useGame.setState({ panel: 'chat', chatTab: 'dm', dmWith: p.id })} />
                <RowAction label={t('people.goto', 'Ir até')} icon="pin" onClick={() => net.gotoPlayer(p.id)} />
              </span>
            ) : null}
          </div>
        );
      })}
      {offline.length ? (
        <>
          <p className="mt-3 px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted">{t('people.offline', 'Offline ({{n}})', { n: offline.length })}</p>
          {offline.map((m) => (
            <div key={m.id} className="group flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-muted hover:bg-white/[0.05]">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.04]">
                <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px]">{m.name}</span>
              <Badge color="gray">{ROLE_LABEL[m.role]}</Badge>
              <RowAction label={t('people.goDesk', 'Ir até a mesa')} icon="desk" onClick={() => goDesk(m.id)} />
            </div>
          ))}
        </>
      ) : null}
    </div>
  );
}
