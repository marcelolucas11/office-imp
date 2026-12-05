// SPDX-License-Identifier: AGPL-3.0-only
// Pop-up de aceno no meio da tela. Não bloqueia o escritório (dá para continuar andando e
// conversando); some sozinho depois de 15 s, que só contam com a página à vista e sem o mouse em cima.
import { useEffect, useRef, useState } from 'react';
import { Button, CloseGlyph, cx } from '@office-imp/ui';
import { avatarPortrait } from '../game/art/avatar';
import { net } from '../game/net';
import { useGame } from '../game/store';
import { WAVE_SHOW_MS, dismissWave, useWaves, waveWait, type WaveItem } from '../game/waves';
import { t } from '../lib/i18n';
import { Ico } from '../lib/icons';
import { desktop } from '../lib/session';

/** Segundos que faltam para poder acenar de novo para esta pessoa (atualiza sozinho enquanto conta). */
export function useWaveWait(id: string): number {
  const sentAt = useWaves((s) => s.sentAt[id]);
  const [, tick] = useState(0);
  const left = Math.ceil(waveWait(id) / 1000);
  useEffect(() => {
    if (!left) return;
    const timer = window.setTimeout(() => tick((n) => n + 1), 1000 - (Date.now() % 1000) + 20);
    return () => window.clearTimeout(timer);
  }, [left, sentAt]);
  return left;
}

/** Botões da janela de aceno do app desktop (aparece com o app em segundo plano). */
function useWaveDesktopBridge() {
  useEffect(
    () =>
      desktop?.onWaveAction?.((a) => {
        if (a.kind === 'goto') net.gotoPlayer(a.from);
        else if (a.kind === 'back') net.wave(a.from);
      }),
    [],
  );
}

export function WavePopups() {
  const items = useWaves((s) => s.items);
  const dnd = useGame((s) => s.players[s.meId]?.status === 'DND');
  useWaveDesktopBridge();
  // entrou em "Não incomodar": os acenos na tela somem
  useEffect(() => {
    if (dnd && useWaves.getState().items.length) useWaves.setState({ items: [] });
  }, [dnd]);
  // Esc fecha o aceno mais recente (sem atrapalhar o Esc das janelas abertas)
  useEffect(() => {
    if (!items.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || useGame.getState().modal) return;
      const last = useWaves.getState().items.at(-1);
      if (last) dismissWave(last.key);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items.length]);
  if (!items.length || dnd) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[65] flex flex-col items-center justify-center gap-3 p-4" data-testid="wave-popups">
      {items.map((w) => (
        <WaveCard key={w.key} w={w} />
      ))}
    </div>
  );
}

function WaveCard({ w }: { w: WaveItem }) {
  const player = useGame((s) => s.players[w.from]);
  const wait = useWaveWait(w.from);
  const [hover, setHover] = useState(false);
  const left = useRef(WAVE_SHOW_MS);

  // some sozinho: conta só com a página à vista e sem o mouse em cima
  useEffect(() => {
    if (hover) return;
    let started = 0;
    let timer: number | null = null;
    const start = () => {
      if (document.hidden || timer) return;
      started = Date.now();
      timer = window.setTimeout(() => dismissWave(w.key), left.current);
    };
    const pause = () => {
      if (!timer) return;
      window.clearTimeout(timer);
      timer = null;
      left.current = Math.max(1500, left.current - (Date.now() - started));
    };
    const onVis = () => (document.hidden ? pause() : start());
    start();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      pause();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [hover, w.key]);

  const gone = !player;
  return (
    <div
      role="alertdialog"
      aria-live="assertive"
      aria-label={t('wave.got', '{{name}} acenou para você.', { name: w.name })}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="oi-pop pointer-events-auto relative w-[340px] max-w-full rounded-2xl border border-gold/40 bg-panel/[0.97] p-4 shadow-[0_24px_64px_rgba(0,0,0,0.6)]"
      data-testid="wave-popup"
    >
      <button
        type="button"
        aria-label={t('app.close', 'Fechar')}
        title={t('app.close', 'Fechar')}
        className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-white/[0.08] hover:text-stone-100"
        onClick={() => dismissWave(w.key)}
        data-testid="wave-close"
      >
        <CloseGlyph size={14} />
      </button>
      <div className="flex items-center gap-3.5 pr-6">
        <div className="relative grid h-[72px] w-[72px] shrink-0 place-items-center overflow-hidden rounded-xl bg-gradient-to-b from-panel-3 to-panel-2 ring-1 ring-white/[0.08]">
          {player ? <img src={avatarPortrait(player.avatar, 3)} alt="" className="pixel h-[64px] w-auto" /> : <span className="text-2xl text-muted">{w.name.slice(0, 1).toUpperCase()}</span>}
          <span className="absolute bottom-1 right-1 grid h-6 w-6 place-items-center rounded-full bg-gold text-ink shadow">
            <Ico name="wave" size={14} stroke={2.4} />
          </span>
        </div>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold leading-snug text-stone-100">
            <span className="text-gold">{w.name}</span> {t('wave.gotTail', 'acenou para você')}
          </p>
          <p className="mt-0.5 text-xs text-muted">{gone ? t('wave.gone', 'Saiu do escritório.') : t('wave.hint', 'Vá até lá para conversar ou acene de volta.')}</p>
        </div>
      </div>
      <div className="mt-3.5 flex gap-2">
        <Button
          small
          className="flex-1 py-1.5"
          disabled={gone}
          onClick={() => {
            net.gotoPlayer(w.from);
            dismissWave(w.key);
          }}
          data-testid="wave-goto"
        >
          <Ico name="pin" size={14} /> {t('wave.goto', 'Ir até lá')}
        </Button>
        <Button
          small
          variant="ghost"
          className={cx('flex-1 py-1.5', wait > 0 && 'tabular-nums')}
          disabled={gone || wait > 0}
          title={wait > 0 ? t('wave.waitShort', 'Você pode acenar de novo em {{n}} s.', { n: wait }) : undefined}
          onClick={() => {
            net.wave(w.from);
            dismissWave(w.key);
          }}
          data-testid="wave-back"
        >
          <Ico name="wave" size={14} /> {wait > 0 ? t('wave.backIn', 'Acenar ({{n}} s)', { n: wait }) : t('wave.back', 'Acenar de volta')}
        </Button>
      </div>
    </div>
  );
}

/** Botão "Acenar" (perfil da pessoa): mostra quanto falta quando ainda está na espera de 30 s. */
export function WaveButton({ id }: { id: string }) {
  const wait = useWaveWait(id);
  return (
    <Button small disabled={wait > 0} className={cx(wait > 0 && 'tabular-nums')} title={wait > 0 ? t('wave.waitShort', 'Você pode acenar de novo em {{n}} s.', { n: wait }) : undefined} onClick={() => net.wave(id)} data-testid="wave-button">
      <Ico name="wave" size={14} /> {wait > 0 ? t('wave.backIn', 'Acenar ({{n}} s)', { n: wait }) : t('people.wave', 'Acenar')}
    </Button>
  );
}
