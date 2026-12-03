// SPDX-License-Identifier: AGPL-3.0-only
// Peças pequenas da interface do escritório (menus, listas de dispositivos, layout dos vídeos),
// usadas pela barra de baixo, pelos vídeos e pelo palco — para tudo ter o mesmo jeito.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IconButton, Segmented, cx } from '@office-imp/ui';
import { useGame, type SettingsTab } from '../game/store';
import { t } from '../lib/i18n';
import { Ico, type IcoName } from '../lib/icons';
import { av, setVideoLayout, useAv, type VideoLayout } from './av';
import type { TrackedStatus } from '@office-imp/shared';

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl';
export const STATUS_KEYS: Partial<Record<TrackedStatus, string>> = { AVAILABLE: 'O', BUSY: 'I', DND: 'U' };
/** Atalhos de microfone e câmera (como no Google Meet). */
export const MIC_KEY = 'D';
export const CAM_KEY = 'E';

/** Abre as Configurações direto numa aba. */
export function openSettings(tab: SettingsTab = 'audio') {
  useGame.setState({ modal: { kind: 'settings', tab } });
}

/** Atalho de teclado mostrado na dica dos botões. */
export function Kbd({ k }: { k: string }) {
  return (
    <kbd>
      {MOD}
      {isMac ? '' : '+'}
      {k}
    </kbd>
  );
}

/** Fecha um menu com clique fora dele (ou do botão que o abriu) e com Esc. */
export function useDismiss(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onClose);
  cb.current = onClose;
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) cb.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        cb.current();
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);
  return ref;
}

/** Caixa de menu que abre em cima do botão. */
export function Pop({ children, align = 'center', className, testid, label, role }: { children: ReactNode; align?: 'left' | 'center' | 'right'; className?: string; testid?: string; label?: string; role?: string }) {
  return (
    <div
      role={role ?? 'menu'}
      aria-label={label}
      data-testid={testid}
      className={cx(
        'oi-pop absolute bottom-[calc(100%+10px)] z-50 max-h-[min(72vh,560px)] overflow-y-auto rounded-2xl border border-white/[0.08] bg-panel p-1.5 text-stone-100 shadow-[0_18px_48px_rgba(0,0,0,0.6)]',
        align === 'left' ? 'left-0' : align === 'right' ? 'right-0' : 'left-1/2 -translate-x-1/2',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function MHead({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-muted">{children}</div>;
}

export function MSep() {
  return <div className="mx-1 my-1.5 h-px bg-white/[0.07]" />;
}

/** Linha de menu: ícone, texto e (opcional) um complemento à direita. */
export function MItem({
  icon,
  children,
  hint,
  right,
  onClick,
  danger,
  checked,
  testid,
  disabled,
  role,
}: {
  icon?: IcoName | ReactNode;
  children: ReactNode;
  hint?: ReactNode;
  right?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  checked?: boolean;
  testid?: string;
  disabled?: boolean;
  role?: 'menuitem' | 'menuitemradio' | 'radio';
}) {
  const r = role ?? (checked === undefined ? 'menuitem' : 'menuitemradio');
  return (
    <button
      type="button"
      role={r}
      aria-checked={r === 'menuitem' ? undefined : Boolean(checked)}
      data-testid={testid}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'group flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        danger ? 'text-red-300 hover:bg-danger/15' : 'text-stone-100 hover:bg-white/[0.07]',
        checked && 'text-white',
      )}
    >
      {icon ? <span className={cx('grid w-[18px] shrink-0 place-items-center', danger ? 'text-red-300' : checked ? 'text-gold' : 'text-muted group-hover:text-stone-100')}>{typeof icon === 'string' ? <Ico name={icon as IcoName} size={18} /> : icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{children}</span>
        {hint ? <span className="mt-0.5 block text-[11px] leading-snug text-muted">{hint}</span> : null}
      </span>
      {right ?? (checked ? <Ico name="check" size={16} className="text-gold" /> : null)}
    </button>
  );
}

/** Linha de menu com chave liga/desliga. */
export function MToggle({ icon, label, hint, checked, onChange, testid }: { icon: IcoName; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; testid?: string }) {
  return (
    <button type="button" role="menuitemcheckbox" aria-checked={checked} data-testid={testid} onClick={() => onChange(!checked)} className="group flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[13px] text-stone-100 transition-colors hover:bg-white/[0.07]">
      <span className="grid w-[18px] shrink-0 place-items-center text-muted group-hover:text-stone-100">
        <Ico name={icon} size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {hint ? <span className="mt-0.5 block text-[11px] leading-snug text-muted">{hint}</span> : null}
      </span>
      <span className={cx('relative h-5 w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-gold' : 'bg-white/15')}>
        <span className={cx('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.4)] transition-[left]', checked ? 'left-[18px]' : 'left-0.5')} />
      </span>
    </button>
  );
}

/** Dispositivos de mídia (lidos quando o menu abre: um fone conectado agora já aparece). */
export function useDevices(kind: MediaDeviceKind, when = true): MediaDeviceInfo[] {
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    if (!when) return;
    let dead = false;
    const load = () => void av.devices(kind).then((l) => !dead && setList(l.filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')));
    load();
    navigator.mediaDevices?.addEventListener?.('devicechange', load);
    return () => {
      dead = true;
      navigator.mediaDevices?.removeEventListener?.('devicechange', load);
    };
  }, [kind, when]);
  return list;
}

export function deviceName(d: MediaDeviceInfo, i: number, kind: MediaDeviceKind): string {
  if (d.label) return d.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '');
  if (kind === 'audioinput') return t('device.mic', 'Microfone {{n}}', { n: i + 1 });
  if (kind === 'videoinput') return t('device.cam', 'Câmera {{n}}', { n: i + 1 });
  return t('device.out', 'Alto-falante {{n}}', { n: i + 1 });
}

/** Lista de dispositivos para escolher (o atual com ✓). */
export function DeviceList({ kind, list, value, testid }: { kind: 'audioinput' | 'videoinput' | 'audiooutput'; list: MediaDeviceInfo[]; value: string; testid?: string }) {
  const known = list.some((d) => d.deviceId === value);
  return (
    <div data-testid={testid}>
      <MItem checked={!value || !known} onClick={() => void av.setDevice(kind, '')}>
        {t('settings.default', 'Padrão do sistema')}
      </MItem>
      {list.map((d, i) => (
        <MItem key={d.deviceId} checked={d.deviceId === value} onClick={() => void av.setDevice(kind, d.deviceId)}>
          {deviceName(d, i, kind)}
        </MItem>
      ))}
    </div>
  );
}

/** Intensidade do filtro de voz (sempre ligado). */
export function MicFilterPicker({ full }: { full?: boolean }) {
  const value = useAv((s) => s.micFilter);
  return (
    <Segmented
      full={full}
      label={t('settings.micFilter', 'Intensidade do filtro')}
      value={value}
      testid="mic-filter"
      onChange={(v) => av.setMicFilter(v)}
      options={[
        { id: 'light', label: t('settings.micFilterLightShort', 'Leve'), title: t('settings.micFilterLightTip', 'Use se a sua voz estiver cortando') },
        { id: 'normal', label: t('settings.micFilterNormalShort', 'Normal'), title: t('settings.micFilterNormalTip', 'Recomendado') },
        { id: 'strong', label: t('settings.micFilterStrongShort', 'Forte'), title: t('settings.micFilterStrongTip', 'Só passa quem está bem perto do microfone') },
      ]}
    />
  );
}

/** Qualidade e prioridade da tela compartilhada. */
export function ScreenQualityPicker({ full }: { full?: boolean }) {
  const res = useAv((s) => s.screenRes);
  const mode = useAv((s) => s.screenFor);
  return (
    <div className="space-y-3" data-testid="screen-quality">
      <div>
        <div className="mb-1.5 text-xs text-muted">{t('settings.screenRes', 'Qualidade da tela compartilhada')}</div>
        <Segmented
          full={full}
          label={t('settings.screenRes', 'Qualidade da tela compartilhada')}
          value={res}
          testid="screen-res"
          onChange={(v) => void av.setScreenPrefs({ screenRes: v })}
          options={[
            { id: '1080', label: t('settings.screen1080', 'Full HD (1080p)') },
            { id: '1440', label: t('settings.screen1440', '2K (1440p)') },
          ]}
        />
      </div>
      <div>
        <div className="mb-1.5 text-xs text-muted">{t('settings.screenFor', 'Priorizar')}</div>
        <Segmented
          full={full}
          label={t('settings.screenFor', 'Priorizar')}
          value={mode}
          testid="screen-for"
          onChange={(v) => void av.setScreenPrefs({ screenFor: v })}
          options={[
            { id: 'text', label: t('settings.screenTextShort', 'Nitidez'), title: t('settings.screenText', 'Nitidez (texto, planilhas, código)') },
            { id: 'motion', label: t('settings.screenMotionShort', 'Movimento'), title: t('settings.screenMotion', 'Movimento (vídeos)') },
          ]}
        />
      </div>
    </div>
  );
}

// ---------- layout dos vídeos ----------
export const LAYOUT_ICON: Record<VideoLayout, string> = {
  bar: 'M3 4h18v4H3zM3 11h18v9H3z',
  spotlight: 'M3 4h18v11H3zM3 18h5v2H3zM10 18h4v2h-4zM16 18h5v2h-5z',
  side: 'M3 5h8v14H3zM13 5h8v14h-8z',
  grid: 'M3 4h8v7H3zM13 4h8v7h-8zM3 13h8v7H3zM13 13h8v7h-8z',
};

export const layoutLabel = (l: VideoLayout) =>
  ({
    bar: t('layout.bar', 'Só a faixa (o mapa fica livre)'),
    spotlight: t('layout.spotlight', 'Destaque'),
    side: t('layout.side', 'Lado a lado'),
    grid: t('layout.grid', 'Mosaico (todos do mesmo tamanho)'),
  })[l];

export function LayoutGlyph({ l, size = 18 }: { l: VideoLayout; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinejoin="round" aria-hidden="true">
      <path d={LAYOUT_ICON[l]} />
    </svg>
  );
}

export function currentLayout(layout: VideoLayout, focus: string | null, simplified: boolean): VideoLayout {
  return layout === 'bar' ? (focus ? 'spotlight' : simplified ? 'grid' : 'bar') : layout;
}

/** Escolha do layout dos vídeos. `compact`: só ícones (no palco); senão, lista com nomes (no menu). */
export function LayoutPicker({ simplified, compact, onDone }: { simplified: boolean; compact?: boolean; onDone?: () => void }) {
  const layout = useAv((s) => s.layout);
  const focus = useAv((s) => s.focus);
  const current = currentLayout(layout, focus, simplified);
  const options: VideoLayout[] = simplified ? ['spotlight', 'side', 'grid'] : ['bar', 'spotlight', 'side', 'grid'];
  const choose = (l: VideoLayout) => {
    setVideoLayout(l);
    onDone?.();
  };
  if (compact) {
    return (
      <div className="flex shrink-0 gap-0.5" role="radiogroup" aria-label={t('layout.title', 'Layout dos vídeos')} data-testid="layout-picker">
        {options
          .filter((l) => l !== 'bar')
          .map((l) => (
            <IconButton key={l} small role="radio" aria-checked={current === l} label={layoutLabel(l)} tipSide="bottom" data-testid={`layout-${l}`} onClick={() => choose(l)} tone={current === l ? 'accent' : 'default'}>
              <LayoutGlyph l={l} size={16} />
            </IconButton>
          ))}
      </div>
    );
  }
  return (
    <div role="radiogroup" aria-label={t('layout.title', 'Layout dos vídeos')}>
      {options.map((l) => (
        <MItem key={l} role="radio" checked={current === l} testid={`layout-${l}`} icon={<LayoutGlyph l={l} />} onClick={() => choose(l)}>
          {layoutLabel(l)}
        </MItem>
      ))}
    </div>
  );
}
