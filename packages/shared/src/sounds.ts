// SPDX-License-Identifier: AGPL-3.0-only
// Sons de aviso do escritório: quais eventos tocam, com que som e em que volume. A administração
// escolhe por escritório (Painel do ADM → Sons) e vale para todos que estão nele; cada pessoa ainda
// pode silenciar tudo só para si nas Configurações.

/** Tudo no escritório que pode tocar um som de aviso. */
export const SOUND_EVENTS = [
  // chamadas e conversa
  'hand',
  'handDown',
  'join',
  'leave',
  'screen',
  'screenStop',
  'emote',
  'muted',
  'micToggle',
  // avisos para você
  'wave',
  'lead',
  'deskItem',
  // chat
  'msgDm',
  'msgNear',
  'msgAll',
  // escritório
  'officeJoin',
  'officeLeave',
  'door',
  'rec',
  'recStop',
  'update',
  'netDown',
  'netBack',
] as const;
export type SoundEvent = (typeof SOUND_EVENTS)[number];

/** Tipos de som (todos gerados por código no app, sem arquivos de áudio). */
export const SOUND_STYLES = ['sino', 'plim', 'bloop', 'bolha', 'ding', 'campainha', 'subida', 'descida', 'gravacao', 'toques', 'clique', 'toc', 'marimba', 'alerta', 'brilho'] as const;
export type SoundStyle = (typeof SOUND_STYLES)[number];

export interface SoundRule {
  /** Desligado: o evento não toca nada. */
  on: boolean;
  sound: SoundStyle;
  /** 0 a 100. */
  volume: number;
}

export interface SoundSettings {
  /** Volume geral dos avisos, 0 a 100 (multiplica o volume de cada evento). */
  master: number;
  events: Record<SoundEvent, SoundRule>;
}

const r = (on: boolean, sound: SoundStyle, volume: number): SoundRule => ({ on, sound, volume });

/**
 * Padrão de fábrica: os sons que já existiam continuam ligados (aceno, mensagens, tela, gravação),
 * a mão levantada passa a tocar, e os avisos que podem cansar (gente passando, reações, portas)
 * começam desligados para a administração ligar se quiser.
 */
export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
  master: 100,
  events: {
    hand: r(true, 'bloop', 70),
    handDown: r(false, 'descida', 45),
    join: r(false, 'bolha', 50),
    leave: r(false, 'descida', 45),
    screen: r(true, 'subida', 60),
    screenStop: r(false, 'descida', 45),
    emote: r(false, 'clique', 45),
    muted: r(true, 'alerta', 60),
    micToggle: r(false, 'clique', 40),
    wave: r(true, 'sino', 70),
    lead: r(true, 'toques', 60),
    deskItem: r(true, 'brilho', 60),
    msgDm: r(true, 'plim', 60),
    msgNear: r(true, 'plim', 55),
    msgAll: r(true, 'plim', 50),
    officeJoin: r(false, 'campainha', 50),
    officeLeave: r(false, 'descida', 45),
    door: r(false, 'toc', 50),
    rec: r(true, 'gravacao', 65),
    recStop: r(true, 'descida', 55),
    update: r(true, 'ding', 60),
    netDown: r(false, 'alerta', 55),
    netBack: r(false, 'marimba', 50),
  },
};

function vol(v: unknown, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback;
  return Math.max(0, Math.min(100, n));
}

/** Completa e corrige o que veio do banco (eventos novos ganham o padrão; valores fora da faixa são ajustados). */
export function soundSettings(raw: unknown): SoundSettings {
  const src = (raw && typeof raw === 'object' ? raw : {}) as { master?: unknown; events?: Record<string, unknown> };
  const events = {} as Record<SoundEvent, SoundRule>;
  for (const e of SOUND_EVENTS) {
    const d = DEFAULT_SOUND_SETTINGS.events[e];
    const x = (src.events && typeof src.events === 'object' ? src.events[e] : undefined) as Partial<SoundRule> | undefined;
    events[e] = {
      on: typeof x?.on === 'boolean' ? x.on : d.on,
      sound: (SOUND_STYLES as readonly string[]).includes(String(x?.sound)) ? (x!.sound as SoundStyle) : d.sound,
      volume: vol(x?.volume, d.volume),
    };
  }
  return { master: vol(src.master, DEFAULT_SOUND_SETTINGS.master), events };
}
