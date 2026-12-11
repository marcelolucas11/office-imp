// SPDX-License-Identifier: AGPL-3.0-only
// Preferência local "Nomes no mapa": quando os nomes dos bonecos e das mesas aparecem.
// Guardada no navegador/app, como "Reduzir animações". O que está escondido aparece ao passar o mouse.
import { create } from 'zustand';

export type NameLabels = 'all' | 'desks' | 'avatars' | 'hover';

export const LABELS_KEY = 'oi-name-labels';
const VALID: readonly NameLabels[] = ['all', 'desks', 'avatars', 'hover'];

export function parseNameLabels(v: string | null | undefined): NameLabels {
  return VALID.includes(v as NameLabels) ? (v as NameLabels) : 'all';
}

/** Nome do boneco fica à vista sem passar o mouse? */
export const showAvatarNames = (m: NameLabels) => m === 'all' || m === 'avatars';
/** Nome da mesa fica à vista sem passar o mouse? */
export const showDeskNames = (m: NameLabels) => m === 'all' || m === 'desks';

function stored(): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(LABELS_KEY);
  } catch {
    return null;
  }
}

export const useNameLabels = create<{ mode: NameLabels }>(() => ({ mode: parseNameLabels(stored()) }));

export function setNameLabels(mode: NameLabels): void {
  try {
    localStorage.setItem(LABELS_KEY, mode);
  } catch {}
  useNameLabels.setState({ mode });
}
