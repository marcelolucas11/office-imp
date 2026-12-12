// SPDX-License-Identifier: AGPL-3.0-only
// Os tipos de som dos avisos, todos sintetizados com Web Audio (sem arquivos). Cada um é escrito no
// nível de referência (k = 1); LEVEL iguala o volume percebido entre eles, e tudo passa por um
// limitador suave para os volumes altos não distorcerem.
import type { SoundStyle } from '@office-imp/shared';

type Ctx = BaseAudioContext;
/** [múltiplo da frequência, nível, quanto da duração ele dura (1 = toda)] */
type Part = readonly [ratio: number, level: number, decay?: number];

interface ToneOpts {
  type?: OscillatorType;
  /** Desliza a frequência até este valor (em 70% da duração, ou em `glideAt`). */
  glideTo?: number;
  glideAt?: number;
  partials?: readonly Part[];
  attack?: number;
  /** Filtro passa-baixa (Hz): amacia ondas quadradas e dente de serra. */
  lowpass?: number;
  /** [velocidade Hz, profundidade Hz] */
  vibrato?: readonly [number, number];
  /** [velocidade Hz, profundidade 0–1] */
  tremolo?: readonly [number, number];
}

/** O som "de sempre": fundamental com um harmônico suave. */
const HARM: readonly Part[] = [
  [1, 1],
  [2, 0.18],
];
/** Sino: parciais fora da série harmônica, os agudos somem antes. */
const BELL: readonly Part[] = [
  [1, 1, 1],
  [2.76, 0.45, 0.55],
  [5.4, 0.22, 0.32],
  [8.93, 0.1, 0.2],
];
/** Corda pinçada (harpa, caixinha). */
const PLUCK: readonly Part[] = [
  [1, 1, 1],
  [2, 0.35, 0.55],
  [3, 0.12, 0.35],
];

const buses = new WeakMap<Ctx, AudioNode>();
const noises = new WeakMap<Ctx, AudioBuffer>();

/** Limitador suave: transparente até 0,6 e arredonda os picos até 0,98 (sem estalo de distorção). */
function softClipCurve(): Float32Array<ArrayBuffer> {
  const n = 4097;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    curve[i] = a <= 0.6 ? x : Math.sign(x) * (0.6 + 0.38 * Math.tanh((a - 0.6) / 0.38));
  }
  return curve;
}
let clipCurve: Float32Array<ArrayBuffer> | null = null;

function bus(c: Ctx): AudioNode {
  let b = buses.get(c);
  if (!b) {
    const shaper = c.createWaveShaper();
    shaper.curve = clipCurve ??= softClipCurve();
    shaper.oversample = '2x';
    shaper.connect(c.destination);
    b = shaper;
    buses.set(c, b);
  }
  return b;
}

function noiseBuffer(c: Ctx): AudioBuffer {
  let buf = noises.get(c);
  if (!buf) {
    buf = c.createBuffer(1, Math.round(c.sampleRate), c.sampleRate);
    const d = buf.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      d[i] = (seed / 0x7fffffff) * 2 - 1;
    }
    noises.set(c, buf);
  }
  return buf;
}

function tone(c: Ctx, freq: number, at: number, dur: number, gain: number, o: ToneOpts = {}) {
  const t0 = c.currentTime + at;
  const attack = o.attack ?? 0.012;
  let dest: AudioNode = bus(c);
  const last = t0 + dur + 0.05;
  if (o.lowpass) {
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = o.lowpass;
    f.connect(dest);
    dest = f;
  }
  if (o.tremolo) {
    const trem = c.createGain();
    trem.gain.value = 1 - o.tremolo[1] / 2;
    const lfo = c.createOscillator();
    const depth = c.createGain();
    lfo.frequency.value = o.tremolo[0];
    depth.gain.value = o.tremolo[1] / 2;
    lfo.connect(depth).connect(trem.gain);
    trem.connect(dest);
    dest = trem;
    lfo.start(t0);
    lfo.stop(last);
  }
  for (const [ratio, level, decay = 1] of o.partials ?? HARM) {
    const end = t0 + Math.max(attack + 0.01, dur * decay);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain * level, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    g.connect(dest);
    const osc = c.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(freq * ratio, t0);
    if (o.glideTo) osc.frequency.exponentialRampToValueAtTime(o.glideTo * ratio, t0 + dur * (o.glideAt ?? 0.7));
    if (o.vibrato) {
      const lfo = c.createOscillator();
      const depth = c.createGain();
      lfo.frequency.value = o.vibrato[0];
      depth.gain.value = o.vibrato[1] * ratio;
      lfo.connect(depth).connect(osc.frequency);
      lfo.start(t0);
      lfo.stop(end + 0.03);
    }
    osc.connect(g);
    osc.start(t0);
    osc.stop(end + 0.03);
  }
}

/** Os sons da 1.18 (mesmo desenho de antes). */
function note(c: Ctx, freq: number, at: number, dur: number, gain: number, type: OscillatorType = 'sine', glideTo?: number) {
  tone(c, freq, at, dur, gain, { type, glideTo });
}

interface NoiseOpts {
  filter?: BiquadFilterType;
  freq?: number;
  q?: number;
  freqTo?: number;
  attack?: number;
}

/** Ruído filtrado (palmas, estalo, chocalho, vento). */
function noise(c: Ctx, at: number, dur: number, gain: number, o: NoiseOpts = {}) {
  const t0 = c.currentTime + at;
  const a = o.attack ?? 0.002;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  const f = c.createBiquadFilter();
  f.type = o.filter ?? 'bandpass';
  f.frequency.setValueAtTime(o.freq ?? 1500, t0);
  if (o.freqTo) f.frequency.exponentialRampToValueAtTime(o.freqTo, t0 + dur);
  f.Q.value = o.q ?? 1;
  const g = c.createGain();
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(dur, a + 0.01));
  src.connect(f).connect(g).connect(bus(c));
  src.start(t0, (at * 7919) % 0.5);
  src.stop(t0 + dur + 0.03);
}

const STYLES: Record<SoundStyle, (c: Ctx, k: number) => void> = {
  // ——— os da 1.18 ———
  sino: (c, k) => {
    note(c, 659.25, 0, 0.2, 0.085 * k);
    note(c, 880, 0.11, 0.2, 0.085 * k);
    note(c, 1108.73, 0.22, 0.42, 0.075 * k);
  },
  plim: (c, k) => {
    note(c, 987.77, 0, 0.1, 0.05 * k);
    note(c, 1318.51, 0.07, 0.16, 0.045 * k);
  },
  bloop: (c, k) => {
    note(c, 440, 0, 0.17, 0.08 * k, 'sine', 660);
    note(c, 880, 0.13, 0.32, 0.065 * k);
  },
  bolha: (c, k) => note(c, 520, 0, 0.13, 0.075 * k, 'sine', 1150),
  ding: (c, k) => {
    note(c, 1046.5, 0, 0.85, 0.07 * k);
    note(c, 2637, 0, 0.35, 0.012 * k);
  },
  campainha: (c, k) => {
    note(c, 659.25, 0, 0.5, 0.08 * k);
    note(c, 523.25, 0.3, 0.7, 0.08 * k);
  },
  subida: (c, k) => {
    note(c, 392, 0, 0.26, 0.06 * k, 'sine', 784);
    note(c, 1174.66, 0.2, 0.24, 0.04 * k);
  },
  descida: (c, k) => {
    note(c, 1046.5, 0, 0.12, 0.05 * k, 'triangle');
    note(c, 784, 0.15, 0.2, 0.05 * k, 'triangle');
  },
  gravacao: (c, k) => {
    note(c, 784, 0, 0.11, 0.07 * k, 'triangle');
    note(c, 784, 0.16, 0.11, 0.07 * k, 'triangle');
    note(c, 1046.5, 0.32, 0.26, 0.07 * k, 'triangle');
  },
  toques: (c, k) => {
    note(c, 880, 0, 0.1, 0.07 * k, 'triangle');
    note(c, 880, 0.14, 0.15, 0.07 * k, 'triangle');
  },
  clique: (c, k) => note(c, 1760, 0, 0.045, 0.06 * k, 'triangle'),
  toc: (c, k) => {
    note(c, 190, 0, 0.09, 0.15 * k, 'sine', 120);
    note(c, 190, 0.16, 0.09, 0.15 * k, 'sine', 120);
  },
  marimba: (c, k) => {
    note(c, 587.33, 0, 0.18, 0.08 * k, 'triangle');
    note(c, 880, 0.1, 0.26, 0.08 * k, 'triangle');
  },
  alerta: (c, k) => {
    for (let i = 0; i < 3; i++) note(c, 1174.66, i * 0.12, 0.09, 0.065 * k, 'triangle');
  },
  brilho: (c, k) => {
    [1318.51, 1567.98, 2093, 2637].forEach((f, i) => note(c, f, i * 0.06, 0.22, 0.04 * k));
  },

  // ——— sinos e campainhas ———
  // sino de balcão de recepção: agudo, metálico e longo
  balcao: (c, k) => {
    noise(c, 0, 0.012, 0.05 * k, { filter: 'highpass', freq: 4000 });
    tone(c, 1760, 0, 1.6, 0.06 * k, { partials: BELL, attack: 0.003 });
  },
  // dois sinos suaves subindo, como chegada de elevador
  elevador: (c, k) => {
    tone(c, 880, 0, 1.1, 0.06 * k, { partials: BELL, attack: 0.004 });
    tone(c, 1108.73, 0.35, 1.3, 0.06 * k, { partials: BELL, attack: 0.004 });
  },
  // triângulo de orquestra: bem agudo, brilhante e demorado
  triangulo: (c, k) =>
    tone(c, 2349.32, 0, 2, 0.04 * k, {
      partials: [
        [1, 1, 1],
        [2.41, 0.5, 0.7],
        [3.93, 0.3, 0.5],
        [5.6, 0.15, 0.35],
      ],
      attack: 0.002,
      tremolo: [7, 0.15],
    }),
  // sinos de vento: notas agudas soltas
  ventos: (c, k) => {
    const notes = [2093, 2637, 1760, 2349.32, 3135.96, 2793.83];
    const at = [0, 0.11, 0.2, 0.34, 0.45, 0.6];
    notes.forEach((f, i) => tone(c, f, at[i]!, 0.9, 0.028 * k, { partials: BELL, attack: 0.002 }));
  },
  // gongo: grave, cheio e que vai sumindo devagar
  gongo: (c, k) =>
    tone(c, 196, 0, 2.6, 0.12 * k, {
      partials: [
        [1, 1, 1],
        [1.48, 0.7, 0.85],
        [2.12, 0.55, 0.7],
        [2.93, 0.4, 0.55],
        [4.18, 0.25, 0.4],
        [5.4, 0.12, 0.3],
      ],
      attack: 0.03,
      tremolo: [3.5, 0.2],
    }),
  // agogô: agudo, grave, agudo
  agogo: (c, k) => {
    const ag: readonly Part[] = [
      [1, 1, 1],
      [2.3, 0.35, 0.5],
      [3.7, 0.15, 0.3],
    ];
    tone(c, 1318.51, 0, 0.28, 0.07 * k, { partials: ag, attack: 0.002 });
    tone(c, 987.77, 0.15, 0.28, 0.07 * k, { partials: ag, attack: 0.002 });
    tone(c, 1318.51, 0.3, 0.36, 0.07 * k, { partials: ag, attack: 0.002 });
  },

  // ——— musicais ———
  xilofone: (c, k) => {
    const xy: readonly Part[] = [
      [1, 1, 1],
      [3.93, 0.32, 0.28],
      [9.2, 0.08, 0.1],
    ];
    tone(c, 783.99, 0, 0.35, 0.08 * k, { partials: xy, attack: 0.002 });
    tone(c, 1046.5, 0.1, 0.45, 0.08 * k, { partials: xy, attack: 0.002 });
  },
  // piano: dó, mi, sol
  piano: (c, k) => {
    const pn: readonly Part[] = [
      [1, 1, 1],
      [2, 0.45, 0.8],
      [3, 0.25, 0.6],
      [4, 0.12, 0.45],
      [5, 0.06, 0.35],
    ];
    [523.25, 659.25, 783.99].forEach((f, i) => tone(c, f, i * 0.12, 1.1 - i * 0.1, 0.055 * k, { partials: pn, attack: 0.004 }));
  },
  // harpa: glissando rápido subindo
  harpa: (c, k) => {
    [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66].forEach((f, i) => tone(c, f, i * 0.04, 0.7, 0.04 * k, { partials: PLUCK, attack: 0.003, type: 'triangle' }));
  },
  kalimba: (c, k) => {
    const kl: readonly Part[] = [
      [1, 1, 1],
      [3, 0.12, 0.3],
      [5.95, 0.1, 0.15],
    ];
    tone(c, 1174.66, 0, 0.6, 0.075 * k, { partials: kl, attack: 0.002 });
    tone(c, 1567.98, 0.12, 0.7, 0.07 * k, { partials: kl, attack: 0.002 });
  },
  // vibrafone: acorde macio com tremolo
  vibrafone: (c, k) => {
    const vb: readonly Part[] = [
      [1, 1, 1],
      [4, 0.2, 0.3],
    ];
    tone(c, 880, 0, 1.3, 0.05 * k, { partials: vb, attack: 0.004, tremolo: [5.5, 0.4] });
    tone(c, 1108.73, 0.08, 1.2, 0.045 * k, { partials: vb, attack: 0.004, tremolo: [5.5, 0.4] });
  },
  // caixinha de música: melodia aguda
  caixinha: (c, k) => {
    const cx: readonly Part[] = [
      [1, 1, 1],
      [2, 0.2, 0.4],
      [4.2, 0.1, 0.2],
    ];
    [1567.98, 2093, 1760, 2349.32].forEach((f, i) => tone(c, f, i * 0.13, 0.55, 0.04 * k, { partials: cx, attack: 0.002 }));
  },
  // acorde suave (maior) que aparece e some
  acorde: (c, k) => {
    [523.25, 659.25, 783.99, 1046.5].forEach((f) => tone(c, f, 0, 1, 0.032 * k, { attack: 0.06 }));
  },
  // "deu certo": arpejo maior subindo
  sucesso: (c, k) => {
    [523.25, 659.25, 783.99].forEach((f, i) => tone(c, f, i * 0.08, 0.2, 0.06 * k, { type: 'triangle' }));
    tone(c, 1046.5, 0.24, 0.55, 0.065 * k, { type: 'triangle' });
  },
  // fanfarra curta: tá-tá-tá-tááá
  fanfarra: (c, k) => {
    const brass = { type: 'sawtooth' as const, lowpass: 2200, partials: [[1, 1]] as const, attack: 0.015 };
    tone(c, 523.25, 0, 0.09, 0.05 * k, brass);
    tone(c, 523.25, 0.11, 0.09, 0.05 * k, brass);
    tone(c, 523.25, 0.22, 0.09, 0.05 * k, brass);
    tone(c, 698.46, 0.33, 0.5, 0.055 * k, { ...brass, vibrato: [6, 4] });
  },

  // ——— interface ———
  pop: (c, k) => {
    tone(c, 1500, 0, 0.07, 0.09 * k, { glideTo: 450, glideAt: 0.6, attack: 0.003 });
    noise(c, 0, 0.02, 0.04 * k, { freq: 2500, q: 1.5 });
  },
  blip: (c, k) => tone(c, 1318.51, 0, 0.08, 0.06 * k, { type: 'square', lowpass: 3000, partials: [[1, 1]], attack: 0.003 }),
  // um bipe só, limpo
  bipe: (c, k) => tone(c, 1000, 0, 0.18, 0.06 * k, { partials: [[1, 1]], attack: 0.005 }),
  // notificação moderna: duas notas em quinta
  notificacao: (c, k) => {
    tone(c, 1318.51, 0, 0.3, 0.06 * k, { partials: BELL, attack: 0.003 });
    tone(c, 1975.53, 0.09, 0.45, 0.055 * k, { partials: BELL, attack: 0.003 });
  },
  // "hein?": sobe no fim
  pergunta: (c, k) => {
    tone(c, 659.25, 0, 0.12, 0.065 * k, { type: 'triangle' });
    tone(c, 880, 0.13, 0.22, 0.065 * k, { type: 'triangle', glideTo: 1046.5 });
  },
  // erro: dois toques graves descendo
  erro: (c, k) => {
    const sq = { type: 'square' as const, lowpass: 1400, partials: [[1, 1]] as const, attack: 0.005 };
    tone(c, 329.63, 0, 0.14, 0.07 * k, sq);
    tone(c, 246.94, 0.17, 0.24, 0.07 * k, sq);
  },
  // digital: arpejo rápido de "computador"
  digital: (c, k) => {
    [1046.5, 1318.51, 1567.98, 2093].forEach((f, i) => tone(c, f, i * 0.045, 0.07, 0.045 * k, { type: 'square', lowpass: 4000, partials: [[1, 1]], attack: 0.002 }));
  },
  // sonar: um ping e o eco
  sonar: (c, k) => {
    tone(c, 1400, 0, 1.2, 0.07 * k, { partials: [[1, 1]], attack: 0.004 });
    tone(c, 1400, 0.38, 0.9, 0.025 * k, { partials: [[1, 1]], attack: 0.004 });
  },
  // swoosh: ar passando rápido
  swoosh: (c, k) => noise(c, 0, 0.38, 0.22 * k, { freq: 350, freqTo: 3500, q: 1.4, attack: 0.14 }),

  // ——— percussão ———
  palmas: (c, k) => {
    for (const t of [0, 0.2]) {
      noise(c, t, 0.012, 0.5 * k, { freq: 1300, q: 1.1 });
      noise(c, t + 0.013, 0.012, 0.45 * k, { freq: 1100, q: 1.1 });
      noise(c, t + 0.026, 0.16, 0.4 * k, { freq: 1200, q: 0.8 });
    }
  },
  // estalar os dedos
  estalo: (c, k) => {
    noise(c, 0, 0.045, 0.4 * k, { filter: 'highpass', freq: 2500, q: 0.7 });
    tone(c, 2100, 0, 0.03, 0.04 * k, { partials: [[1, 1]], attack: 0.001 });
  },
  // tambor: tum-tum
  tambor: (c, k) => {
    tone(c, 180, 0, 0.32, 0.22 * k, { glideTo: 90, glideAt: 0.5, partials: [[1, 1], [1.6, 0.3, 0.4]], attack: 0.003 });
    noise(c, 0, 0.04, 0.12 * k, { filter: 'lowpass', freq: 1500 });
    tone(c, 240, 0.17, 0.32, 0.2 * k, { glideTo: 120, glideAt: 0.5, partials: [[1, 1], [1.6, 0.3, 0.4]], attack: 0.003 });
    noise(c, 0.17, 0.04, 0.12 * k, { filter: 'lowpass', freq: 1800 });
  },
  chocalho: (c, k) => {
    noise(c, 0, 0.11, 0.3 * k, { filter: 'highpass', freq: 5000, attack: 0.03 });
    noise(c, 0.15, 0.13, 0.3 * k, { filter: 'highpass', freq: 5000, attack: 0.03 });
  },

  // ——— natureza e divertidos ———
  // gota d'água: plip-plip
  gota: (c, k) => {
    tone(c, 650, 0, 0.12, 0.1 * k, { glideTo: 1700, glideAt: 0.45, partials: [[1, 1]], attack: 0.003 });
    tone(c, 900, 0.17, 0.1, 0.07 * k, { glideTo: 2200, glideAt: 0.45, partials: [[1, 1]], attack: 0.003 });
  },
  // passarinho: trinados rápidos
  passaro: (c, k) => {
    for (let i = 0; i < 3; i++) tone(c, 2800, i * 0.09, 0.07, 0.045 * k, { glideTo: 4200, glideAt: 0.8, partials: [[1, 1]], attack: 0.004 });
    tone(c, 4000, 0.32, 0.16, 0.045 * k, { glideTo: 2600, partials: [[1, 1]], attack: 0.004, vibrato: [30, 250] });
  },
  // grilo: cri-cri
  grilo: (c, k) => {
    for (let i = 0; i < 3; i++) tone(c, 4400, i * 0.19, 0.13, 0.04 * k, { partials: [[1, 1]], attack: 0.005, tremolo: [38, 1] });
  },
  // varinha mágica: glissando agudo cheio de brilho
  varinha: (c, k) => {
    const scale = [1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093, 2349.32, 2637, 3135.96, 3520];
    scale.forEach((f, i) => tone(c, f, i * 0.03, 0.35, 0.026 * k, { partials: BELL, attack: 0.002 }));
  },
  // laser: piu!
  laser: (c, k) => tone(c, 1900, 0, 0.26, 0.05 * k, { type: 'sawtooth', lowpass: 3500, glideTo: 180, glideAt: 0.9, partials: [[1, 1]], attack: 0.003 }),
  // moeda: duas notas rápidas e brilhantes
  moeda: (c, k) => {
    tone(c, 1567.98, 0, 0.08, 0.06 * k, { type: 'triangle', attack: 0.002 });
    tone(c, 2093, 0.07, 0.4, 0.06 * k, { type: 'triangle', attack: 0.002 });
  },
  // assobio: fiu-fiu
  assobio: (c, k) => {
    tone(c, 1100, 0, 0.2, 0.06 * k, { glideTo: 2100, glideAt: 0.9, partials: [[1, 1]], attack: 0.03 });
    tone(c, 1300, 0.26, 0.34, 0.06 * k, { glideTo: 900, glideAt: 0.9, partials: [[1, 1]], attack: 0.03, vibrato: [6, 30] });
  },
  // mola: bóing
  boing: (c, k) => tone(c, 170, 0, 0.5, 0.13 * k, { glideTo: 420, glideAt: 0.25, partials: [[1, 1], [2, 0.3]], attack: 0.004, vibrato: [14, 45] }),
};

/**
 * Ajuste de volume de cada tipo para soarem igualmente altos (medido com ponderação de audição,
 * janela de 150 ms; referência: "sino"), sem passar de 0,15 de pico em k = 1. 1 = como foi desenhado.
 */
export const LEVEL: Partial<Record<SoundStyle, number>> = {
  plim: 2.02,
  bloop: 1.35,
  bolha: 1.92,
  ding: 0.92,
  campainha: 0.94,
  subida: 1.88,
  descida: 2.68,
  gravacao: 1.84,
  toques: 2.11,
  clique: 2.63,
  toc: 0.96,
  marimba: 1.33,
  alerta: 2.09,
  brilho: 1.3,
  balcao: 0.68,
  elevador: 0.83,
  triangulo: 0.89,
  ventos: 1.15,
  gongo: 0.33,
  agogo: 1.24,
  xilofone: 0.89,
  piano: 0.82,
  harpa: 1.05,
  kalimba: 0.82,
  vibrafone: 1.06,
  caixinha: 1.3,
  acorde: 0.88,
  sucesso: 1.33,
  fanfarra: 2.02,
  pop: 1.52,
  blip: 2.11,
  bipe: 2.26,
  notificacao: 0.95,
  pergunta: 1.97,
  erro: 1.45,
  digital: 1.66,
  sonar: 0.8,
  swoosh: 2.02,
  palmas: 0.76,
  estalo: 0.33,
  tambor: 0.53,
  chocalho: 0.35,
  gota: 1.53,
  passaro: 2.11,
  grilo: 3.43,
  varinha: 1.08,
  laser: 2.63,
  moeda: 1.36,
  assobio: 1.43,
  boing: 0.68,
};

/** Toca um tipo de som num contexto de áudio (também usado para medir os níveis fora da tela). */
export function ringOn(c: BaseAudioContext, sound: SoundStyle, k: number) {
  try {
    (STYLES[sound] ?? STYLES.plim)(c, k * (LEVEL[sound] ?? 1));
  } catch {}
}

export const STYLE_IDS = Object.keys(STYLES) as SoundStyle[];

/** Grupos da lista de tipos no Painel do ADM (cada tipo aparece em um só). */
export const STYLE_GROUP_IDS = {
  bells: ['sino', 'ding', 'campainha', 'balcao', 'elevador', 'triangulo', 'ventos', 'gongo', 'agogo'],
  music: ['plim', 'marimba', 'xilofone', 'piano', 'harpa', 'kalimba', 'vibrafone', 'caixinha', 'acorde', 'sucesso', 'fanfarra', 'brilho'],
  ui: ['bloop', 'bolha', 'pop', 'clique', 'blip', 'bipe', 'toques', 'alerta', 'notificacao', 'pergunta', 'erro', 'subida', 'descida', 'gravacao', 'digital', 'sonar', 'swoosh'],
  perc: ['toc', 'palmas', 'estalo', 'tambor', 'chocalho'],
  fun: ['gota', 'passaro', 'grilo', 'varinha', 'laser', 'moeda', 'assobio', 'boing'],
} as const satisfies Record<string, readonly SoundStyle[]>;
