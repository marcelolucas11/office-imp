// SPDX-License-Identifier: AGPL-3.0-only
// Aba "Cor" (visual v2, Fase E): as variantes de um objeto como amostras com a miniatura do sprite
// naquela cor. Usada no Mapmaker (objeto selecionado ou item da paleta antes de colocar) e na Build
// Tool (decoração e a própria mesa). O setup das mesas de trabalho não fica mais aqui (1.15): é uma
// configuração própria, em `SetupPicker`.
import { useMemo, type ReactNode } from 'react';
import { OBJECT_DEFS, deskSetups, objColor, objectColors } from '@office-imp/shared';
import { cx } from '@office-imp/ui';
import { objectIcon } from '../game/art/objects';
import { t } from '../lib/i18n';

/**
 * Fundo das miniaturas de objeto (paleta do Mapmaker, Build Tool e aba "Cor"): um cinza médio, como
 * um piso. No fundo quase preto dos painéis, o contorno escuro e os objetos escuros (cadeira
 * grafite, mouse, mousepad) sumiam.
 */
export const ICON_TILE = 'rounded-md bg-[#5d6270]';

/** O tipo tem o que escolher no canto (mais de uma cor, ou setups de mesa)? */
export function hasVariants(type: string): boolean {
  return objectColors(type).length > 1 || deskSetups(type).length > 0;
}

interface Props {
  type: string;
  /** Cor em uso (id da variante; ausente = padrão do tipo). */
  color?: string;
  onColor?: (id: string) => void;
  /** Linha abaixo do título (para quem vale a escolha). */
  note?: ReactNode;
  /** Botão de recolher o painel. */
  onHide?: () => void;
  className?: string;
  testid?: string;
}

export function ColorTab({ type, color, onColor, note, onHide, className, testid = 'color-tab' }: Props) {
  const def = OBJECT_DEFS[type];
  const colors = useMemo(() => (onColor ? objectColors(type) : []), [onColor, type]);
  const curColor = objColor({ type, color })?.id;
  // mesa de trabalho: a amostra mostra só a mesa (o setup tem o painel dele)
  const bare = deskSetups(type).length ? 'none' : undefined;
  const items = useMemo(() => colors.map((c) => ({ id: c.id, label: c.label, hex: c.hex, icon: objectIcon(type, c.id, bare, 48, true) })), [type, bare, colors]);
  if (!def || colors.length < 2) return null;
  const currentLabel = items.find((i) => i.id === curColor)?.label ?? '';
  return (
    <div className={cx('w-60 rounded-xl border border-gold/50 bg-panel/95 p-2 shadow-2xl', className)} data-testid={testid}>
      <div className="mb-1 flex items-center gap-1">
        <span className="rounded-md bg-gold/20 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gold">{t('colorTab.color', 'Cor')}</span>
        <span className="ml-auto truncate text-[11px] text-muted" title={def.label}>
          {def.label}
        </span>
        {onHide ? (
          <button type="button" aria-label={t('colorTab.hide', 'Recolher')} title={t('colorTab.hide', 'Recolher')} onClick={onHide} className="rounded px-1 text-muted hover:text-stone-100">
            –
          </button>
        ) : null}
      </div>
      {note ? <p className="mb-1 text-[11px] leading-snug text-muted">{note}</p> : null}
      <div className="grid grid-cols-4 gap-1">
        {items.map((it) => (
          <button
            key={it.id}
            type="button"
            title={it.label}
            aria-label={it.label}
            aria-pressed={it.id === curColor}
            data-testid={`${testid}-color-${it.id}`}
            onClick={() => onColor?.(it.id)}
            className={cx('relative grid aspect-square place-items-center rounded-lg border-2 bg-[#5d6270]', it.id === curColor ? 'border-gold' : 'border-transparent hover:border-line')}
          >
            <img src={it.icon} alt="" className="pixel h-12 w-12" />
            <span className="absolute bottom-0.5 right-0.5 h-2 w-2 rounded-full border border-black/50" style={{ background: it.hex }} />
          </button>
        ))}
      </div>
      <p className="mt-1 truncate text-xs" data-testid={`${testid}-current`}>
        <span className="text-muted">{t('colorTab.colorIs', 'Cor:')}</span> <span className="text-gold">{currentLabel}</span>
      </p>
    </div>
  );
}
