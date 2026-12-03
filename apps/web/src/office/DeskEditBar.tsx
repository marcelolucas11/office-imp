// SPDX-License-Identifier: AGPL-3.0-only
// Barra da Build Tool no mapa: aparece enquanto a pessoa edita a própria mesa. Mostra o objeto
// selecionado com os botões (cor, apagar), as teclas (setas, Del, Esc) e o caminho para adicionar mais.
import { useEffect } from 'react';
import { MAX_DESK_DECOR, OBJECT_DEFS } from '@office-imp/shared';
import { Button, IconButton, cx } from '@office-imp/ui';
import { objectIcon } from '../game/art/objects';
import { net } from '../game/net';
import { useGame } from '../game/store';
import { t } from '../lib/i18n';
import { Ico } from '../lib/icons';
import { hasVariants, ICON_TILE } from './ColorTab';
import { decorSpotOk, myDeskEdit } from './deskEdit';
import { hintBottom, useBarChips } from './Dock';
import { isTyping } from './scene';

function K({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-white/15 bg-white/[0.06] px-1 py-px font-sans text-[10px] text-stone-200">{children}</kbd>;
}

export const stopDeskEdit = () => useGame.setState({ deskEdit: false, deskSel: null });

/** Apaga a decoração selecionada (a mesma do botão e da tecla Del). */
function removeSelected() {
  const id = useGame.getState().deskSel;
  if (!id) return;
  net.send('decor:remove', { id });
  useGame.setState({ deskSel: null });
}

function nudge(dx: number, dy: number) {
  const g = useGame.getState();
  const e = myDeskEdit(g);
  const o = e?.mine.find((m) => m.id === g.deskSel);
  if (!e || !o) return;
  if (decorSpotOk(e, o, o.x + dx, o.y + dy)) net.send('decor:move', { id: o.id, x: o.x + dx, y: o.y + dy });
}

export function DeskEditBar() {
  const editing = useGame((s) => s.deskEdit && !s.buildMode);
  const sel = useGame((s) => (s.deskSel ? (s.map?.objects.find((o) => o.id === s.deskSel) ?? null) : null));
  const count = useGame((s) => {
    const deskId = s.players[s.meId]?.deskId;
    return deskId && s.map ? s.map.objects.filter((o) => o.ownerDeskId === deskId).length : -1;
  });
  const hide = useGame((s) => s.simplified || (s.mini && !s.miniExt));
  const chips = useBarChips();

  // perdeu a mesa (deixou o posto): sai da edição; o selecionado sumiu (apagado): tira a seleção
  useEffect(() => {
    if (editing && count < 0) stopDeskEdit();
  }, [editing, count]);
  useEffect(() => {
    const g = useGame.getState();
    if (g.deskSel && !sel) useGame.setState({ deskSel: null });
  }, [sel]);

  // teclas: Del apaga, setas movem 1 bloco, Esc tira a seleção (e depois sai da edição)
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      const g = useGame.getState();
      if (g.modal || g.admin || isTyping() || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && g.deskSel) {
        e.preventDefault();
        removeSelected();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (g.deskSel) useGame.setState({ deskSel: null });
        else stopDeskEdit();
      } else if (e.key.startsWith('Arrow') && g.deskSel) {
        e.preventDefault();
        nudge(e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0, e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing]);

  if (!editing || hide || count < 0) return null;
  const name = sel ? sel.props?.title || OBJECT_DEFS[sel.type]?.label || sel.type : '';
  return (
    <div className="absolute left-1/2 z-30 w-[min(640px,calc(100vw-24px))] -translate-x-1/2 rounded-2xl border border-ok/40 bg-panel/95 p-2 shadow-[0_18px_48px_rgba(0,0,0,0.55)]" style={{ bottom: hintBottom(chips) - 10 }} data-testid="desk-edit-bar">
      <div className="flex items-center gap-2 px-1.5">
        <Ico name="pencil" size={16} className="text-ok" />
        <span className="text-[13px] font-semibold">{t('deskEdit.title', 'Editando a sua mesa')}</span>
        <span className="text-xs text-muted">{t('deskEdit.count', '{{n}} de {{max}} objetos', { n: count, max: MAX_DESK_DECOR })}</span>
        <span className="ml-auto flex items-center gap-1.5">
          <Button small variant="subtle" onClick={() => useGame.setState({ modal: { kind: 'myDesk', tab: 'decor' } })} data-testid="desk-edit-add">
            <Ico name="plus" size={14} /> {t('deskEdit.add', 'Adicionar objeto')}
          </Button>
          <Button small onClick={stopDeskEdit} data-testid="desk-edit-done">
            <Ico name="check" size={14} /> {t('deskEdit.done', 'Concluir')}
          </Button>
        </span>
      </div>
      <div className={cx('mt-2 flex min-h-11 items-center gap-2 rounded-xl px-2 py-1.5', sel ? 'bg-gold/10 ring-1 ring-inset ring-gold/40' : 'bg-white/[0.04]')}>
        {sel ? (
          <>
            <img src={objectIcon(sel.type, sel.color)} alt="" className={cx('pixel h-8 w-8', ICON_TILE)} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium" data-testid="desk-edit-selected">
                {name}
              </span>
              <span className="block text-[11px] text-muted">{t('deskEdit.selHint', 'Arraste no mapa para mover')}</span>
            </span>
            {hasVariants(sel.type) ? (
              <Button small variant="subtle" onClick={() => useGame.setState({ modal: { kind: 'myDesk', tab: 'decor', decorId: sel.id } })} data-testid="desk-edit-color">
                <Ico name="palette" size={14} /> {t('deskEdit.color', 'Cor')}
              </Button>
            ) : null}
            <Button small variant="danger" onClick={removeSelected} data-testid="desk-edit-delete">
              <Ico name="trash" size={14} /> {t('deskEdit.delete', 'Apagar')} <kbd className="font-sans text-[11px] opacity-75">Del</kbd>
            </Button>
            <IconButton small label={t('deskEdit.deselect', 'Tirar a seleção (Esc)')} tip={false} title={t('deskEdit.deselect', 'Tirar a seleção (Esc)')} onClick={() => useGame.setState({ deskSel: null })}>
              <Ico name="close" size={15} />
            </IconButton>
          </>
        ) : (
          <span className="flex items-center gap-2 px-1 text-xs text-muted">
            <Ico name="pointer" size={15} />
            {count ? t('deskEdit.pick', 'Clique num objeto seu (contorno branco) para selecionar e arraste para mover.') : t('deskEdit.empty', 'A sua mesa ainda não tem objetos. Use “Adicionar objeto”.')}
          </span>
        )}
      </div>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-1 gap-y-1 px-1.5 text-[11px] text-muted">
        <K>←↑↓→</K> {t('deskEdit.kMove', 'move 1 bloco')} · <K>Del</K> {t('deskEdit.kDel', 'apaga o selecionado')} · <K>Esc</K> {t('deskEdit.kEsc', 'tira a seleção / sai')}
      </p>
    </div>
  );
}
