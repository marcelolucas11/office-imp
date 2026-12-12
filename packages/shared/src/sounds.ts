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

/** Tipos de som (todos gerados por código no app, sem arquivos de áudio). Os 15 primeiros são da 1.18. */
export const SOUND_STYLES = [
  'sino',
  'plim',
  'bloop',
  'bolha',
  'ding',
  'campainha',
  'subida',
  'descida',
  'gravacao',
  'toques',
  'clique',
  'toc',
  'marimba',
  'alerta',
  'brilho',
  // sinos e campainhas
  'balcao',
  'elevador',
  'triangulo',
  'ventos',
  'gongo',
  'agogo',
  // musicais
  'xilofone',
  'piano',
  'harpa',
  'kalimba',
  'vibrafone',
  'caixinha',
  'acorde',
  'sucesso',
  'fanfarra',
  // interface
  'pop',
  'blip',
  'bipe',
  'notificacao',
  'pergunta',
  'erro',
  'digital',
  'sonar',
  'swoosh',
  // percussão
  'palmas',
  'estalo',
  'tambor',
  'chocalho',
  // natureza e divertidos
  'gota',
  'passaro',
  'grilo',
  'varinha',
  'laser',
  'moeda',
  'assobio',
  'boing',
] as const;
export type SoundStyle = (typeof SOUND_STYLES)[number];

/**
 * Versão da escala de volume. Na 1 (1.18) o volume geral ia até o nível dos sons antigos; na 2 (1.19)
 * esse nível passou a ser 25% e 100% fica 4× mais alto. Configuração salva sem versão é da escala 1.
 */
export const SOUND_SETTINGS_VERSION = 2;
/** Quanto o volume geral em 100% amplifica em relação ao nível antigo (que agora é 25%). */
export const SOUND_MASTER_BOOST = 4;

export interface SoundRule {
  /** Desligado: o evento não toca nada. */
  on: boolean;
  sound: SoundStyle;
  /** 0 a 100. */
  volume: number;
}

export interface SoundSettings {
  /** Escala do volume (ver SOUND_SETTINGS_VERSION). */
  v: number;
  /** Volume geral dos avisos, 0 a 100 (25 = nível antigo; 100 = 4× mais alto). Multiplica o de cada evento. */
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
  v: SOUND_SETTINGS_VERSION,
  master: 100 / SOUND_MASTER_BOOST,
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
  const src = (raw && typeof raw === 'object' ? raw : {}) as { v?: unknown; master?: unknown; events?: Record<string, unknown> };
  // salvo na escala antiga (1.18): o mesmo volume de antes vira 1/4 na escala nova
  const legacy = src.v !== SOUND_SETTINGS_VERSION;
  const master = typeof src.master === 'number' && legacy ? src.master / SOUND_MASTER_BOOST : src.master;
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
  return { v: SOUND_SETTINGS_VERSION, master: vol(master, DEFAULT_SOUND_SETTINGS.master), events };
}
