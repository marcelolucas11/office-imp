// SPDX-License-Identifier: AGPL-3.0-only
// Sons curtos gerados por código (sem arquivos de áudio). Quais eventos tocam, com que som e em que
// volume é a administração que escolhe por escritório (Painel do ADM → Sons); cada pessoa ainda pode
// silenciar tudo só para si (Configurações → Escritório). Tocam na saída de som escolhida.
import { create } from 'zustand';
import { DEFAULT_SOUND_SETTINGS, soundSettings, type SoundEvent, type SoundSettings, type SoundStyle } from '@office-imp/shared';

const SOUNDS_KEY = 'oi-sounds';

function loadOn(): boolean {
  try {
    return localStorage.getItem(SOUNDS_KEY) !== '0';
  } catch {
    return true;
  }
}

/** Preferência local: tocar os sons de aviso (vale para todos os eventos). */
export const useSounds = create<{ on: boolean }>(() => ({ on: loadOn() }));

export function setSoundsOn(on: boolean) {
  useSounds.setState({ on });
  try {
    localStorage.setItem(SOUNDS_KEY, on ? '1' : '0');
  } catch {}
}

/** Regras do escritório (chegam do servidor e mudam na hora quando a administração salva). */
let config: SoundSettings = DEFAULT_SOUND_SETTINGS;
export function setSoundConfig(raw: unknown) {
  config = soundSettings(raw);
}
export function soundConfig(): SoundSettings {
  return config;
}

/** "Não incomodar": só tocam os avisos sobre você mesmo (gravação, microfone, conexão, atualização). */
let dnd = false;
export function setSoundDnd(on: boolean) {
  dnd = on;
}
const LOUD_IN_DND = new Set<SoundEvent>(['rec', 'recStop', 'muted', 'micToggle', 'update', 'netDown', 'netBack']);

let ctx: AudioContext | null = null;
let sinkId = '';
/** Último toque de cada evento (para não empilhar o mesmo som várias vezes seguidas). */
const lastAt = new Map<SoundEvent, number>();
/** Intervalo mínimo entre dois toques do mesmo evento (ms). */
const GAP: Partial<Record<SoundEvent, number>> = {
  msgDm: 1200,
  msgNear: 1200,
  msgAll: 1500,
  join: 2500,
  leave: 2500,
  officeJoin: 3000,
  officeLeave: 3000,
  emote: 700,
  door: 700,
  hand: 800,
  handDown: 800,
  micToggle: 150,
};

let idleTimer: number | null = null;

function audio(): AudioContext | null {
  try {
    if (!ctx) {
      ctx = new AudioContext({ latencyHint: 'interactive' });
      applySink();
    }
    return ctx;
  } catch {
    return null;
  }
}

/** Depois de tocar, o áudio dos avisos para de rodar (não gasta processamento parado). */
function sleepSoon() {
  if (idleTimer) window.clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {
    idleTimer = null;
    if (ctx?.state === 'running') void ctx.suspend().catch(() => {});
  }, 2500);
}

function applySink() {
  const withSink = ctx as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
  if (withSink?.setSinkId) void withSink.setSinkId(sinkId).catch(() => {});
}

/** Saída de som escolhida nas Configurações ('' = a padrão do sistema). */
export function setSoundOutput(id: string) {
  if (id === sinkId) return;
  sinkId = id;
  applySink();
}

/**
 * O navegador só deixa o áudio começar depois de um clique ou tecla. Prepara o som no primeiro
 * gesto, para o aviso tocar mesmo com o app em segundo plano depois.
 */
export function primeSounds(): () => void {
  const go = () => {
    off();
    const c = audio();
    if (c?.state === 'suspended') void c.resume().then(sleepSoon, () => {});
  };
  const off = () => {
    window.removeEventListener('pointerdown', go, true);
    window.removeEventListener('keydown', go, true);
  };
  window.addEventListener('pointerdown', go, true);
  window.addEventListener('keydown', go, true);
  return off;
}

/** Volume 0–100 do evento × volume geral 0–100 → ganho. Em 60% fica no nível dos sons antigos. */
export function soundGain(volume: number, master: number): number {
  return (Math.max(0, Math.min(100, volume)) / 100) * (Math.max(0, Math.min(100, master)) / 100) * 1.7;
}

/** O que tocaria agora para este evento (null = nada), já com as regras do escritório e a pessoa. */
export function soundFor(event: SoundEvent): { sound: SoundStyle; gain: number } | null {
  if (!useSounds.getState().on) return null;
  if (dnd && !LOUD_IN_DND.has(event)) return null;
  const rule = config.events[event];
  if (!rule?.on) return null;
  const gain = soundGain(rule.volume, config.master);
  return gain > 0 ? { sound: rule.sound, gain } : null;
}

export function playSound(event: SoundEvent) {
  const s = soundFor(event);
  if (!s) return;
  const now = performance.now();
  if (now - (lastAt.get(event) ?? -1e9) < (GAP[event] ?? 400)) return;
  lastAt.set(event, now);
  start(s.sound, s.gain);
  // registro só para os testes de ponta a ponta (existe quando o teste cria window.__oiSoundLog)
  const log = (globalThis as { __oiSoundLog?: unknown }).__oiSoundLog;
  if (Array.isArray(log)) log.push(`${event}:${s.sound}`);
}

/** Toca um tipo de som num volume, sem olhar as regras (botão "Testar" do Painel do ADM). */
export function previewSound(sound: SoundStyle, volume: number, master = 100) {
  const gain = soundGain(volume, master);
  if (gain > 0) start(sound, gain);
}

function start(sound: SoundStyle, gain: number) {
  const c = audio();
  if (!c) return;
  if (c.state === 'running') ring(c, sound, gain);
  else void c.resume().then(() => ring(c, sound, gain), () => {});
  sleepSoon();
}

/** Uma nota com um harmônico suave (soa menos "bip" que a onda pura). */
function note(c: AudioContext, freq: number, at: number, dur: number, gain: number, type: OscillatorType = 'sine', glideTo?: number) {
  const t0 = c.currentTime + at;
  const g = c.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  g.connect(c.destination);
  for (const [mult, level] of [
    [1, 1],
    [2, 0.18],
  ] as const) {
    const osc = c.createOscillator();
    const lg = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq * mult, t0);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo * mult, t0 + dur * 0.7);
    lg.gain.value = level;
    osc.connect(lg).connect(g);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
  }
}

/** Cada tipo de som, no nível de referência (k = 1 é o volume dos sons antigos). */
const STYLES: Record<SoundStyle, (c: AudioContext, k: number) => void> = {
  // três notas subindo, alegre e fácil de reconhecer
  sino: (c, k) => {
    note(c, 659.25, 0, 0.2, 0.085 * k);
    note(c, 880, 0.11, 0.2, 0.085 * k);
    note(c, 1108.73, 0.22, 0.42, 0.075 * k);
  },
  // um "plim" curto e baixo
  plim: (c, k) => {
    note(c, 987.77, 0, 0.1, 0.05 * k);
    note(c, 1318.51, 0.07, 0.16, 0.045 * k);
  },
  // "bu-blim" macio subindo (mão levantada)
  bloop: (c, k) => {
    note(c, 440, 0, 0.17, 0.08 * k, 'sine', 660);
    note(c, 880, 0.13, 0.32, 0.065 * k);
  },
  // bolha estourando: subida rápida
  bolha: (c, k) => note(c, 520, 0, 0.13, 0.075 * k, 'sine', 1150),
  // um sino só, que soa por mais tempo
  ding: (c, k) => {
    note(c, 1046.5, 0, 0.85, 0.07 * k);
    note(c, 2637, 0, 0.35, 0.012 * k);
  },
  // "dim-dom" de campainha
  campainha: (c, k) => {
    note(c, 659.25, 0, 0.5, 0.08 * k);
    note(c, 523.25, 0.3, 0.7, 0.08 * k);
  },
  // subida rápida e um brilho no fim
  subida: (c, k) => {
    note(c, 392, 0, 0.26, 0.06 * k, 'sine', 784);
    note(c, 1174.66, 0.2, 0.24, 0.04 * k);
  },
  // dois toques descendo, mais baixos
  descida: (c, k) => {
    note(c, 1046.5, 0, 0.12, 0.05 * k, 'triangle');
    note(c, 784, 0.15, 0.2, 0.05 * k, 'triangle');
  },
  // dois toques e um mais alto (bem diferente dos outros)
  gravacao: (c, k) => {
    note(c, 784, 0, 0.11, 0.07 * k, 'triangle');
    note(c, 784, 0.16, 0.11, 0.07 * k, 'triangle');
    note(c, 1046.5, 0.32, 0.26, 0.07 * k, 'triangle');
  },
  // dois toques iguais
  toques: (c, k) => {
    note(c, 880, 0, 0.1, 0.07 * k, 'triangle');
    note(c, 880, 0.14, 0.15, 0.07 * k, 'triangle');
  },
  // clique curtinho
  clique: (c, k) => note(c, 1760, 0, 0.045, 0.06 * k, 'triangle'),
  // "toc-toc" grave, como bater na porta
  toc: (c, k) => {
    note(c, 190, 0, 0.09, 0.15 * k, 'sine', 120);
    note(c, 190, 0.16, 0.09, 0.15 * k, 'sine', 120);
  },
  // madeira: duas notas secas
  marimba: (c, k) => {
    note(c, 587.33, 0, 0.18, 0.08 * k, 'triangle');
    note(c, 880, 0.1, 0.26, 0.08 * k, 'triangle');
  },
  // três bipes rápidos para chamar a atenção
  alerta: (c, k) => {
    for (let i = 0; i < 3; i++) note(c, 1174.66, i * 0.12, 0.09, 0.065 * k, 'triangle');
  },
  // arpejo agudo e rápido
  brilho: (c, k) => {
    [1318.51, 1567.98, 2093, 2637].forEach((f, i) => note(c, f, i * 0.06, 0.22, 0.04 * k));
  },
};

function ring(c: AudioContext, sound: SoundStyle, k: number) {
  try {
    (STYLES[sound] ?? STYLES.plim)(c, k);
  } catch {}
}

/** Toca um som curto na saída escolhida (botão "Testar" das Configurações de áudio). */
export async function playTest(sinkId: string): Promise<void> {
  const test = new AudioContext();
  try {
    const withSink = test as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (sinkId && withSink.setSinkId) await withSink.setSinkId(sinkId).catch(() => {});
    if (test.state === 'suspended') await test.resume();
    const at = test.currentTime + 0.05;
    [523.25, 659.25, 783.99].forEach((f, i) => {
      const osc = test.createOscillator();
      const g = test.createGain();
      osc.frequency.value = f;
      g.gain.setValueAtTime(0, at + i * 0.16);
      g.gain.linearRampToValueAtTime(0.09, at + i * 0.16 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, at + i * 0.16 + 0.32);
      osc.connect(g).connect(test.destination);
      osc.start(at + i * 0.16);
      osc.stop(at + i * 0.16 + 0.35);
    });
    await new Promise((r) => setTimeout(r, 900));
  } finally {
    void test.close().catch(() => {});
  }
}
