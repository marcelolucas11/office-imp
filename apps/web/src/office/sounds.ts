// SPDX-License-Identifier: AGPL-3.0-only
// Sons curtos gerados por código (sem arquivos de áudio). Tocam na saída de som escolhida nas
// Configurações e podem ser desligados lá (Escritório → Sons de aviso).
import { create } from 'zustand';

export type SoundKind = 'wave' | 'screen' | 'msg' | 'rec' | 'recStop' | 'join';

const SOUNDS_KEY = 'oi-sounds';

function loadOn(): boolean {
  try {
    return localStorage.getItem(SOUNDS_KEY) !== '0';
  } catch {
    return true;
  }
}

/** Preferência local: tocar os sons de aviso (aceno, mensagem, tela compartilhada, gravação). */
export const useSounds = create<{ on: boolean }>(() => ({ on: loadOn() }));

export function setSoundsOn(on: boolean) {
  useSounds.setState({ on });
  try {
    localStorage.setItem(SOUNDS_KEY, on ? '1' : '0');
  } catch {}
}

let ctx: AudioContext | null = null;
let sinkId = '';
/** Último toque de cada som (para não empilhar o mesmo som várias vezes seguidas). */
const lastAt = new Map<SoundKind, number>();
/** Intervalo mínimo entre dois toques do mesmo som (ms). */
const GAP: Partial<Record<SoundKind, number>> = { msg: 1200 };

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

export function playSound(kind: SoundKind) {
  if (!useSounds.getState().on) return;
  const now = performance.now();
  if (now - (lastAt.get(kind) ?? -1e9) < (GAP[kind] ?? 400)) return;
  lastAt.set(kind, now);
  const c = audio();
  if (!c) return;
  if (c.state === 'running') ring(c, kind);
  else void c.resume().then(() => ring(c, kind), () => {});
  sleepSoon();
}

function ring(c: AudioContext, kind: SoundKind) {
  try {
    switch (kind) {
      case 'wave':
        // aceno (pop-up): três notas subindo, alegre e fácil de reconhecer
        note(c, 659.25, 0, 0.2, 0.085);
        note(c, 880, 0.11, 0.2, 0.085);
        note(c, 1108.73, 0.22, 0.42, 0.075);
        break;
      case 'msg':
        // mensagem: um "plim" curto e baixo
        note(c, 987.77, 0, 0.1, 0.05);
        note(c, 1318.51, 0.07, 0.16, 0.045);
        break;
      case 'screen':
        // tela compartilhada: subida rápida e um brilho no fim
        note(c, 392, 0, 0.26, 0.06, 'sine', 784);
        note(c, 1174.66, 0.2, 0.24, 0.04);
        break;
      case 'rec':
        // gravação de áudio começou: dois toques e um mais alto (bem diferente dos outros)
        note(c, 784, 0, 0.11, 0.07, 'triangle');
        note(c, 784, 0.16, 0.11, 0.07, 'triangle');
        note(c, 1046.5, 0.32, 0.26, 0.07, 'triangle');
        break;
      case 'recStop':
        // gravação terminou: dois toques descendo, mais baixos
        note(c, 1046.5, 0, 0.12, 0.05, 'triangle');
        note(c, 784, 0.15, 0.2, 0.05, 'triangle');
        break;
      default:
        note(c, 440, 0, 0.12, 0.04);
    }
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
