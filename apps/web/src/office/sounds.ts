// SPDX-License-Identifier: AGPL-3.0-only
// Sons curtos gerados por código (sem arquivos de áudio). Quais eventos tocam, com que som e em que
// volume é a administração que escolhe por escritório (Painel do ADM → Sons); cada pessoa ainda pode
// silenciar tudo só para si (Configurações → Escritório). Tocam na saída de som escolhida.
import { create } from 'zustand';
import { DEFAULT_SOUND_SETTINGS, SOUND_MASTER_BOOST, soundSettings, type SoundEvent, type SoundSettings, type SoundStyle } from '@office-imp/shared';
import { ringOn } from './sound-styles';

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

/**
 * Volume 0–100 do evento × volume geral 0–100 → ganho. Com o geral em 25% (padrão) e o evento em 60%
 * fica no nível dos sons da 1.18; o geral em 100% deixa tudo 4× mais alto.
 */
export function soundGain(volume: number, master: number): number {
  return (Math.max(0, Math.min(100, volume)) / 100) * (Math.max(0, Math.min(100, master)) / 100) * 1.7 * SOUND_MASTER_BOOST;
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
export function previewSound(sound: SoundStyle, volume: number, master = DEFAULT_SOUND_SETTINGS.master) {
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

function ring(c: AudioContext, sound: SoundStyle, k: number) {
  ringOn(c, sound, k);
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
