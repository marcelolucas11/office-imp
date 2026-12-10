// SPDX-License-Identifier: AGPL-3.0-only
// Escolha do setup de uma mesa de trabalho (1.15): uma configuração própria, separada da cor e do
// modelo da mesa. As miniaturas mostram cada setup numa mesa com a cor em uso, separadas por grupo
// (monitores, notebooks, gamer, criativos). Usada na Build Tool (a própria mesa) e no Mapmaker.
import { useMemo, type ReactNode } from 'react';
import { DESK_SETUP_GROUPS, OBJECT_DEFS, deskSetups, objColor, objSetup, objectColors, type DeskSetupGroup } from '@office-imp/shared';
import { cx } from '@office-imp/ui';
import { objectIcon } from '../game/art/objects';
import { t } from '../lib/i18n';

/** Lado da miniatura: uma mesa de 2 blocos (64 px) cabe inteira em pixels de 1:1, sem borrar. */
export const SETUP_THUMB = 66;

const GROUP_LABEL: Record<DeskSetupGroup, () => string> = {
  desktop: () => t('setupPicker.desktop', 'Monitores e PCs'),
  laptop: () => t('setupPicker.laptop', 'Notebooks e tablet'),
  gamer: () => t('setupPicker.gamer', 'Gamer e streaming'),
  studio: () => t('setupPicker.studio', 'Criativos e retrô'),
  other: () => t('setupPicker.other', 'Sem computador'),
};

/**
 * Mesa usada nas miniaturas: a própria, se tiver 2 blocos de largura; senão a mesa reta de 2 blocos
 * com a mesma cor (o setup é o mesmo em qualquer mesa, e a de 3 blocos sairia reduzida e borrada).
 */
export function setupThumbDesk(type: string, color?: string): { type: string; color?: string } {
  if ((OBJECT_DEFS[type]?.w ?? 2) <= 2) return { type, color };
  const c = objColor({ type, color })?.id;
  return { type: 'desk', color: c && objectColors('desk').some((x) => x.id === c) ? c : undefined };
}

interface Props {
  /** Tipo da mesa (modelo em uso). */
  type: string;
  /** Cor da mesa em uso (só para as miniaturas). */
  color?: string;
  /** Setup em uso (ausente = padrão). */
  setup?: string;
  onPick: (id: string) => void;
  /** Linha abaixo do título (para quem vale a escolha). */
  note?: ReactNode;
  /** Botão de recolher o painel. */
  onHide?: () => void;
  /** Conteúdo extra no fim do painel (ex.: voltar ao setup original). */
  footer?: ReactNode;
  /** Altura máxima da lista (rola dentro dela). */
  listClassName?: string;
  className?: string;
  testid?: string;
}

export function SetupPicker({ type, color, setup, onPick, note, onHide, footer, listClassName = 'max-h-[min(26rem,52vh)]', className, testid = 'setup-picker' }: Props) {
  const setups = deskSetups(type);
  const thumb = setupThumbDesk(type, color);
  const current = objSetup({ type, setup })?.id;
  const groups = useMemo(
    () =>
      DESK_SETUP_GROUPS.map((g) => ({
        g,
        items: setups.filter((s) => s.group === g).map((s) => ({ id: s.id, label: s.label, icon: objectIcon(thumb.type, thumb.color, s.id, SETUP_THUMB, true) })),
      })).filter((x) => x.items.length),
    [setups, thumb.type, thumb.color],
  );
  if (!setups.length) return null;
  const currentLabel = setups.find((s) => s.id === current)?.label ?? '';
  return (
    <div className={cx('flex w-[22rem] max-w-full flex-col rounded-xl border border-gold/50 bg-panel/95 p-2 shadow-2xl', className)} data-testid={testid}>
      <div className="mb-1 flex items-center gap-1">
        <span className="rounded-md bg-gold/20 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gold">{t('setupPicker.title', 'Setup')}</span>
        <span className="ml-auto truncate text-[11px] text-muted">{t('setupPicker.count', '{{n}} opções', { n: setups.length })}</span>
        {onHide ? (
          <button type="button" aria-label={t('colorTab.hide', 'Recolher')} title={t('colorTab.hide', 'Recolher')} onClick={onHide} className="rounded px-1 text-muted hover:text-stone-100">
            –
          </button>
        ) : null}
      </div>
      {note ? <p className="mb-1 text-[11px] leading-snug text-muted">{note}</p> : null}
      <div className={cx('min-h-0 space-y-2 overflow-y-auto pr-1', listClassName)}>
        {groups.map(({ g, items }) => (
          <div key={g} data-testid={`${testid}-group-${g}`}>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted">{GROUP_LABEL[g]()}</p>
            <div className="grid grid-cols-4 gap-1">
              {items.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  title={it.label}
                  aria-label={it.label}
                  aria-pressed={it.id === current}
                  data-testid={`${testid}-${it.id}`}
                  onClick={() => onPick(it.id)}
                  className={cx('grid aspect-square place-items-center overflow-hidden rounded-lg border-2 bg-[#5d6270]', it.id === current ? 'border-gold' : 'border-transparent hover:border-line')}
                >
                  <img src={it.icon} alt="" width={SETUP_THUMB} height={SETUP_THUMB} className="pixel max-w-none" />
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-1 truncate text-xs" data-testid={`${testid}-current`}>
        <span className="text-muted">{t('colorTab.setupIs', 'Setup:')}</span> <span className="text-gold">{currentLabel}</span>
      </p>
      {footer}
    </div>
  );
}
