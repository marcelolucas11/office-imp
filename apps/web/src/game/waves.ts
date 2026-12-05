// SPDX-License-Identifier: AGPL-3.0-only
// Acenos: o pop-up no meio da tela de quem recebe e a espera de 30 s entre dois acenos para a
// mesma pessoa. Com o app em segundo plano (outra janela na frente, minimizado ou no Modo Mini),
// o app desktop mostra o pop-up numa janela própria por cima de tudo; no navegador ele aparece na
// página e o sistema mostra uma notificação. Em "Não incomodar" nada aparece.
import { create } from 'zustand';
import { WAVE_COOLDOWN_MS } from '@office-imp/shared';
import { t } from '../lib/i18n';
import { desktop, toast } from '../lib/session';
import { avatarPortrait } from './art/avatar';
import { useGame } from './store';

export interface WaveItem {
  key: string;
  from: string;
  name: string;
  at: number;
}

interface WaveState {
  /** Acenos recebidos que estão na tela (o mais novo por último). */
  items: WaveItem[];
  /** Quando você acenou para cada pessoa (id → quando), confirmado pelo servidor. */
  sentAt: Record<string, number>;
}

export const useWaves = create<WaveState>(() => ({ items: [], sentAt: {} }));

/** Quanto tempo o pop-up fica na tela (pausa com o mouse em cima). */
export const WAVE_SHOW_MS = 15_000;
/** No máximo três pop-ups de uma vez (o mais antigo sai). */
const MAX_ITEMS = 3;

/** Falta quanto (ms) para poder acenar de novo para esta pessoa (0 = já pode). */
export function waveWait(to: string, now = Date.now()): number {
  const at = useWaves.getState().sentAt[to];
  return at ? Math.max(0, WAVE_COOLDOWN_MS - (now - at)) : 0;
}

/** O servidor confirmou o aceno (ou avisou que ainda falta esperar): começa a contar daqui. */
export function markWaveSent(to: string, at: number) {
  useWaves.setState((s) => ({ sentAt: { ...s.sentAt, [to]: at } }));
}

/** O app está em segundo plano? (outra janela na frente, minimizado, escondido ou no Modo Mini) */
function inBackground(): boolean {
  const g = useGame.getState();
  return document.hidden || !document.hasFocus() || g.winHidden;
}

/** Chegou um aceno: pop-up no meio da tela (ou numa janela própria, com o app em segundo plano). */
export function receiveWave(from: string, name: string, notify: (title: string, body: string) => void) {
  const g = useGame.getState();
  const body = t('wave.got', '{{name}} acenou para você.', { name });
  if (desktop?.wavePopup && inBackground()) {
    const p = g.players[from];
    desktop.wavePopup({ from, name, title: body, avatar: p ? avatarPortrait(p.avatar, 3) : '', labels: popupLabels() });
    return;
  }
  const item: WaveItem = { key: `${from}:${Date.now()}`, from, name, at: Date.now() };
  // a mesma pessoa de novo: troca o pop-up dela em vez de empilhar outro
  useWaves.setState((s) => ({ items: [...s.items.filter((w) => w.from !== from), item].slice(-MAX_ITEMS) }));
  // navegador (ou app desktop antigo) em segundo plano: o pop-up espera na página e o sistema avisa
  if (inBackground()) notify(t('wave.title', 'Aceno'), body);
}

export function dismissWave(key: string) {
  useWaves.setState((s) => ({ items: s.items.filter((w) => w.key !== key) }));
}

/** Textos da janela do app desktop (ela não tem as traduções da página). */
function popupLabels() {
  return {
    goto: t('wave.goto', 'Ir até lá'),
    back: t('wave.back', 'Acenar de volta'),
    close: t('app.close', 'Fechar'),
  };
}

/** Acena para alguém, respeitando a espera de 30 s para a mesma pessoa. */
export function sendWave(send: (type: string, data: unknown) => void, to: string) {
  const left = waveWait(to);
  if (left > 0) {
    const name = useGame.getState().players[to]?.name ?? '';
    toast(t('wave.wait', 'Espere {{n}} s para acenar de novo para {{name}}.', { n: Math.ceil(left / 1000), name }), 'info');
    return;
  }
  send('wave', { to });
}
