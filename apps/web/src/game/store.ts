// SPDX-License-Identifier: AGPL-3.0-only
import { create } from 'zustand';
import type { AvView, ChatMessage, DeskInfo, DeskItem, MapObject, MusicChannel, OfficeMap, PlayerState, SoundSettings } from '@office-imp/shared';

/** `paused`: saiu do escritório porque o computador foi dormir (tampa, suspensão); volta ao acordar. */
export type Phase = 'idle' | 'connecting' | 'online' | 'reconnecting' | 'paused' | 'kicked' | 'error';

export interface OfficeInfo {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  settings: { awayMinutes: number; notesRestrictedToAdmins: boolean; monitoringNotice: string; interactionDistance?: number; sounds?: SoundSettings };
}

/** Abas das Configurações (cada assunto separado). */
export type SettingsTab = 'audio' | 'video' | 'screen' | 'office' | 'account';

export type ModalState =
  | { kind: 'object'; object: MapObject }
  | { kind: 'desk'; deskId: string }
  | { kind: 'profile'; playerId: string }
  | { kind: 'settings'; tab?: SettingsTab }
  | { kind: 'radio' }
  | { kind: 'calendar' }
  | { kind: 'mapmaker' }
  | { kind: 'avatar' }
  | { kind: 'customStatus' }
  | { kind: 'myDesk'; tab?: 'inbox' | 'decor'; decorId?: string }
  | { kind: 'notes' }
  | null;

export interface GameState {
  phase: Phase;
  /**
   * 'weak': a conexão com o escritório caiu e o app está reconectando sem sair (o servidor segura a
   * pessoa no escritório e na call por até 30 s). A interface continua, com um aviso discreto.
   */
  link: 'ok' | 'weak';
  kickReason: string | null;
  error: string | null;
  errorCode: string | null;
  office: OfficeInfo | null;
  canAdmin: boolean;
  livekitUrl: string;
  /**
   * Mapa como o escritório vê: o publicado (`baseMap`) com a cor e o setup que cada ocupante
   * escolheu para a mesa dele (`applyDeskLooks`). É o que a cena, o mini-mapa e os painéis usam.
   */
  map: OfficeMap | null;
  /** Mapa publicado, sem os looks das mesas: é o que o Mapmaker edita. */
  baseMap: OfficeMap | null;
  mapRev: number;
  meId: string;
  players: Record<string, PlayerState>;
  av: AvView;
  desks: DeskInfo[];
  deskItems: DeskItem[];
  chat: ChatMessage[];
  unread: number;
  music: MusicChannel[];
  recordings: Record<string, string>;
  /** Portas abertas (id → true). As demais estão fechadas e bloqueiam a passagem. */
  doors: Record<string, true>;
  timeOffset: number;
  forceUpdateAt: number | null;
  panel: 'chat' | 'people' | null;
  chatTab: 'near' | 'all' | 'dm';
  dmWith: string | null;
  simplified: boolean;
  mini: boolean;
  /** O Modo Mini está numa janela à parte (app desktop ou Picture-in-Picture do navegador). */
  miniExt: boolean;
  /** App desktop: a janela principal está escondida ou minimizada (Modo Mini, bandeja). */
  winHidden: boolean;
  minimap: boolean;
  buildMode: string | null;
  buildProps: Record<string, any> | null;
  /** Cor (id da variante) do objeto que a Build Tool vai colocar. */
  buildColor: string | null;
  /** Editando a própria mesa direto no mapa (selecionar, arrastar, apagar). */
  deskEdit: boolean;
  /** Decoração selecionada nessa edição. */
  deskSel: string | null;
  following: string | null;
  modal: ModalState;
  /**
   * Painel do ADM aberto por cima do escritório (seção atual) ou null. Fica fora de `modal` para
   * que os outros modais (configurações, perfil…) abram por cima dele sem fechá-lo.
   */
  admin: string | null;
  hint: { text: string; object?: MapObject } | null;
  set: (patch: Partial<GameState>) => void;
  me: () => PlayerState | null;
}

const EMPTY_AV: AvView = { room: 'open', peers: [], spotlight: [] };

export const useGame = create<GameState>((set, get) => ({
  phase: 'idle',
  link: 'ok',
  kickReason: null,
  error: null,
  errorCode: null,
  office: null,
  canAdmin: false,
  livekitUrl: '',
  map: null,
  baseMap: null,
  mapRev: 0,
  meId: '',
  players: {},
  av: EMPTY_AV,
  desks: [],
  deskItems: [],
  chat: [],
  unread: 0,
  music: [],
  recordings: {},
  doors: {},
  timeOffset: 0,
  forceUpdateAt: null,
  panel: null,
  chatTab: 'all',
  dmWith: null,
  simplified: false,
  mini: false,
  miniExt: false,
  winHidden: false,
  minimap: true,
  buildMode: null,
  buildProps: null,
  buildColor: null,
  deskEdit: false,
  deskSel: null,
  following: null,
  modal: null,
  admin: null,
  hint: null,
  set: (patch) => set(patch),
  me: () => get().players[get().meId] ?? null,
}));

export function resetGame() {
  useGame.setState({
    phase: 'idle',
    link: 'ok',
    kickReason: null,
    error: null,
    errorCode: null,
    office: null,
    map: null,
    baseMap: null,
    meId: '',
    players: {},
    av: EMPTY_AV,
    desks: [],
    deskItems: [],
    chat: [],
    unread: 0,
    music: [],
    recordings: {},
    doors: {},
    forceUpdateAt: null,
    panel: null,
    modal: null,
    admin: null,
    hint: null,
    following: null,
    buildMode: null,
    buildProps: null,
    buildColor: null,
    deskEdit: false,
    deskSel: null,
    simplified: false,
  });
}

export const serverNow = () => Date.now() + useGame.getState().timeOffset;
