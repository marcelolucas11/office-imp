// SPDX-License-Identifier: AGPL-3.0-only
// Setups de mesa do visual v2: o que fica em cima do tampo de uma mesa de trabalho
// (`MapObject.setup`, ver `DESK_SETUPS` em `@office-imp/shared`). Cada setup é desenhado como
// peças separadas (contorno próprio) sobre o tampo e serve em qualquer tipo de mesa: a mesa só
// informa onde fica o tampo (`SetupSpot`).
// Nada de marcas: o notebook prata e o all-in-one são genéricos, sem logo.
import { PAL, type Mat } from './palette';
import { Sprite, mix, noise } from './prim';

/** Onde o setup pode ser desenhado: o tampo da mesa, visto pela mesa. */
export interface SetupSpot {
  /** Centro (x) de quem senta à mesa: o setup é centrado aqui, sem sair do tampo. */
  cx: number;
  /** Primeira linha (y) do tampo, a do fundo. O monitor sobe a partir daqui. */
  y: number;
  /** Primeira e última coluna do tampo. */
  x0: number;
  x1: number;
}

/**
 * Desenha a tela no retângulo dado. `k` = quadro da animação (Fase F, 0 a 6): o quadro 0 é a tela
 * estática; os outros mudam só um detalhe (cursor piscando, linha sendo digitada, um ponto que pisca).
 */
type ScreenPainter = (p: Sprite, x: number, y: number, w: number, h: number, k?: number) => void;

/** Cores das luzes RGB (fans e teclado do PC gamer): a única parte "arco-íris" do catálogo. */
export const RGB = ['#f0465a', '#f59a3c', '#f2d95c', '#5ee37f', '#3fd0e8', '#5c7cf0', '#a06cf5'];

/** Cor RGB `i` deslocada `k` passos (as luzes andam uma cor por quadro e dão a volta em 7). */
export const rgbAt = (i: number, k = 0): string => RGB[(((i + k) % RGB.length) + RGB.length) % RGB.length];

/** Quadros dos setups (telas, luzes RGB e LED): 7, um ciclo inteiro das cores RGB. */
export const SETUP_FRAMES = 7;

/**
 * Digitação numa linha de texto da tela, em 7 quadros: 0 = estática (linha inteira, sem cursor),
 * 1 = cursor aceso, 2 = apagado, 3 a 6 = a linha é reescrita, 2 px por quadro, com o cursor na ponta.
 * Devolve quantos px faltam na linha e se o cursor aparece.
 */
export function typing(k: number): { cut: number; cursor: boolean } {
  const f = ((Math.floor(k) % SETUP_FRAMES) + SETUP_FRAMES) % SETUP_FRAMES;
  if (f === 0 || f === 2) return { cut: 0, cursor: false };
  if (f === 1) return { cut: 0, cursor: true };
  return { cut: (6 - f) * 2, cursor: true };
}

/** Posição x de um conjunto de `width` px centrado em `spot.cx`, sem sair do tampo. */
function fit(spot: SetupSpot, width: number, margin = 1): number {
  const min = spot.x0 + margin;
  const max = spot.x1 - margin - width + 1;
  return Math.max(min, Math.min(max, Math.round(spot.cx - width / 2)));
}

// ---------- telas (chapadas: sem brilho nem gradiente) ----------

const SCR = PAL.screen;

/** Janela de trabalho: a tela do monitor de antes do visual v2 (barra azul, linhas e um detalhe dourado). */
const screenWork: ScreenPainter = (p, x, y, w, h, k = 0) => {
  p.rect(x, y, w, h, SCR.base);
  p.rect(x + 2, y + 2, Math.min(10, w - 4), 2, '#6aa5ec');
  const lines = [w - 6, w - 10, w - 8].filter((_, i) => y + 5 + i * 2 < y + h - 3);
  const tp = typing(k);
  lines.forEach((len, i) => {
    const ly = y + 5 + i * 2;
    const full = Math.max(3, len);
    // a última linha é a que está sendo digitada
    const last = i === lines.length - 1;
    const shown = last ? Math.max(1, full - tp.cut) : full;
    p.rect(x + 2, ly, shown, 1, SCR.hi);
    if (last && tp.cursor) p.px(x + 2 + shown + 1, ly, '#e9ecf2');
  });
  p.rect(x + 2, y + h - 3, Math.min(7, w - 4), 1, PAL.gold.base);
};

/** Gráfico de barras (segundo monitor). */
/** A última barra do gráfico "ao vivo" sobe e desce 1 px por quadro. */
const CHART_LIVE = [0, 0, 1, 1, 2, 1, 0];

const screenChart: ScreenPainter = (p, x, y, w, h, k = 0) => {
  p.rect(x, y, w, h, SCR.base);
  p.rect(x + 2, y + 2, 5, 1, SCR.hi);
  const bars = [4, 7, 5, 9, 6 + CHART_LIVE[k % SETUP_FRAMES]];
  const colors = ['#6aa5ec', '#6aa5ec', PAL.gold.base, '#58b97a', '#6aa5ec'];
  bars.forEach((bh, i) => {
    const bx = x + 2 + i * 3;
    if (bx + 2 > x + w - 1) return;
    const hh = Math.min(bh, h - 5);
    p.rect(bx, y + h - 2 - hh, 2, hh, colors[i]);
  });
  p.rect(x + 1, y + h - 2, w - 2, 1, SCR.light);
};

/** Jogo no ultrawide: céu escuro, montanhas, barra de vida e mini-mapa. */
/** Jogo: o personagem (ponto branco) anda de um lado para o outro e o ponto do mini-mapa pisca. */
const GAME_WALK = [0, 1, 1, 0, -1, -1, 0];

const screenGame: ScreenPainter = (p, x, y, w, h, k = 0) => {
  const f = k % SETUP_FRAMES;
  p.rect(x, y, w, h, '#1b2140');
  p.rect(x, y + h - 3, w, 3, '#2a4a3c');
  const far = '#39446a';
  const near = '#2b3554';
  for (let i = 0; i < w; i++) {
    const a = Math.abs(((i + 5) % 16) - 8);
    const b = Math.abs(((i + 13) % 22) - 11);
    const hf = Math.max(1, Math.min(h - 6, Math.round((h - 3) * 0.75) - a));
    const hn = Math.max(1, Math.min(h - 7, Math.round((h - 3) * 0.6) - b));
    p.rect(x + i, y + h - 3 - hf, 1, hf, far);
    p.rect(x + i, y + h - 3 - hn, 1, hn, near);
  }
  p.rect(x + 2, y + 1, 6, 1, '#58d27a');
  p.rect(x + 8, y + 1, 2, 1, '#e0525a');
  p.rect(x + w - 6, y + 1, 4, 3, '#55607f');
  if (f < 4) p.px(x + w - 4, y + 2, '#f2d95c');
  p.px(x + Math.floor(w / 2) + GAME_WALK[f], y + Math.floor(h / 2), '#f4f6fb');
};

/** Área de trabalho com uma janela clara (notebook prata). */
const screenWindow: ScreenPainter = (p, x, y, w, h, k = 0) => {
  p.rect(x, y, w, h, '#33456e');
  p.rect(x, y, w, 1, '#4a5d8a');
  const ww = Math.min(12, w - 6);
  const wx = x + Math.floor((w - ww) / 2) + 1;
  p.rect(wx, y + 2, ww, h - 4, PAL.paper.base);
  p.rect(wx, y + 2, ww, 2, PAL.gold.base);
  p.rect(wx + 1, y + 5, ww - 4, 1, PAL.metal.base);
  // a segunda linha do documento está sendo digitada (no máximo 4 px a menos, para caber o cursor)
  const tp = typing(k);
  const len = Math.max(1, ww - 6 - Math.min(4, tp.cut));
  p.rect(wx + 1, y + 7, len, 1, PAL.metal.base);
  if (tp.cursor) p.px(wx + 1 + len + 1, y + 7, PAL.metal.dark);
  p.rect(x + 1, y + 3, 2, 2, '#6aa5ec');
  p.rect(x + 1, y + 6, 2, 2, '#58b97a');
};

/** Terminal escuro com linhas verdes (notebook comum). */
/** Comando sendo digitado no prompt: px de texto e cursor aceso, por quadro (0 = só o cursor, estático). */
const TERM_TYPE: [number, boolean][] = [
  [0, true],
  [0, false],
  [0, true],
  [2, true],
  [4, true],
  [6, true],
  [6, false],
];

const screenTerminal: ScreenPainter = (p, x, y, w, h, k = 0) => {
  p.rect(x, y, w, h, '#14161b');
  const lens = [8, 12, 6, 10];
  lens.forEach((len, i) => {
    const ly = y + 1 + i * 2;
    if (ly < y + h - 1) p.rect(x + 1, ly, Math.min(len, w - 3), 1, i === 2 ? PAL.gold.base : '#58b97a');
  });
  const [typed, cursor] = TERM_TYPE[k % SETUP_FRAMES];
  if (typed) p.rect(x + 1, y + h - 2, typed, 1, '#58b97a');
  if (cursor) p.px(x + 1 + (typed ? typed + 1 : 0), y + h - 2, '#e9ecf2');
};

/** Papel de parede de paisagem com uma barra de ícones (all-in-one). */
const screenWallpaper: ScreenPainter = (p, x, y, w, h, k = 0) => {
  const f = k % SETUP_FRAMES;
  p.rect(x, y, w, h, '#5d8fd6');
  p.rect(x, y + Math.floor(h / 2) - 1, w, h, '#86b3e6');
  for (let i = 0; i < w; i++) {
    const far = Math.max(1, 7 - Math.abs(((i + 3) % 18) - 9)) + 1;
    const near = Math.max(0, 4 - Math.abs(((i + 12) % 14) - 7)) + 1;
    p.rect(x + i, y + h - far, 1, far, '#3e8247');
    p.rect(x + i, y + h - near, 1, near, '#2f6b3a');
  }
  p.rect(x + w - 6, y + 2, 3, 3, '#f6e3a8');
  const dock = Math.min(10, w - 6);
  const dx = x + Math.floor((w - dock) / 2);
  p.rect(dx, y + h - 2, dock, 1, '#e9ecf2');
  p.px(dx + 1, y + h - 2, '#e0525a');
  // um ícone do dock "pula" (app abrindo) e depois aparece um aviso no canto
  p.px(dx + 3, y + h - 2 - (f === 1 || f === 3 ? 1 : 0), '#6aa5ec');
  p.px(dx + 5, y + h - 2, PAL.gold.base);
  if (f >= 4) p.px(x + 1, y + 1, '#e0525a');
};

// ---------- telas dos setups da 1.15 ----------

/** Retângulo recortado na área (cx0, cy0)–(cx1, cy1), para conteúdo que rola dentro da tela. */
function clipRect(p: Sprite, x: number, y: number, w: number, h: number, c: string, cx0: number, cy0: number, cx1: number, cy1: number): void {
  const x0 = Math.max(x, cx0);
  const y0 = Math.max(y, cy0);
  const x1 = Math.min(x + w - 1, cx1);
  const y1 = Math.min(y + h - 1, cy1);
  if (x1 >= x0 && y1 >= y0) p.rect(x0, y0, x1 - x0 + 1, y1 - y0 + 1, c);
}

const frameOf = (k: number) => ((Math.floor(k) % SETUP_FRAMES) + SETUP_FRAMES) % SETUP_FRAMES;

/** Painel de métricas: cartões de KPI e um gráfico de área; a ponta da linha sobe e desce (dado ao vivo). */
const DASH_WAVE = [0, 1, 0, -1, 1, 0, 2, 1, 0, 1, -1, 0];
const DASH_LIVE = [0, 1, 2, 2, 1, 0, -1];
const KPI = [PAL.gold.base, '#58b97a', '#6aa5ec', '#e0525a'];

const screenDash: ScreenPainter = (p, x, y, w, h, k = 0) => {
  const f = frameOf(k);
  p.rect(x, y, w, h, '#1c2233');
  const cards = Math.max(1, Math.min(4, Math.floor((w - 1) / 7)));
  const cw = Math.floor((w - 1) / cards) - 1;
  for (let i = 0; i < cards; i++) {
    const cx = x + 1 + i * (cw + 1);
    p.rect(cx, y + 1, cw, 3, '#2a3350');
    const len = Math.max(1, cw - 2 - ((i + 1) % 3));
    // o primeiro KPI cresce enquanto o gráfico sobe
    p.rect(cx + 1, y + 2, i === 0 && f >= 2 && f <= 4 ? Math.min(cw - 2, len + 1) : len, 1, KPI[i]);
  }
  const base = y + h - 2;
  const span = base - (y + 5);
  if (span < 2) return;
  p.rect(x + 1, y + h - 1, w - 2, 1, '#3b4566');
  const n = w - 2;
  for (let i = 0; i < n; i++) {
    let v = Math.round(span * (0.2 + (0.65 * i) / Math.max(1, n - 1))) + DASH_WAVE[i % DASH_WAVE.length];
    if (i >= n - 2) v += DASH_LIVE[f];
    v = Math.max(0, Math.min(span, v));
    const cx = x + 1 + i;
    p.rect(cx, base - v + 1, 1, v, '#24493a');
    p.px(cx, base - v, '#58d27a');
  }
};

/** Editor de código: margem escura e linhas com cores de sintaxe; a última linha está sendo digitada. */
const CODE_IND = [0, 2, 4, 4, 2, 4, 6, 2, 0, 2];
const CODE_TOK: [number, number][][] = [
  [[3, 0], [5, 1], [1, 4]],
  [[2, 0], [4, 5], [3, 2]],
  [[5, 1], [1, 4], [6, 2]],
  [[4, 5], [2, 3], [1, 4]],
  [[3, 0], [6, 1]],
  [[7, 6]],
  [[2, 0], [3, 1], [4, 2]],
  [[5, 5], [1, 4], [2, 3]],
  [[1, 4]],
  [[3, 0], [4, 1], [3, 5]],
];
const SYNTAX = ['#c38bf0', '#c9d1e6', '#9bd67a', '#e8a35c', '#8a91a8', '#6aa5ec', '#5c6580'];

const screenCode: ScreenPainter = (p, x, y, w, h, k = 0) => {
  p.rect(x, y, w, h, '#1b1d26');
  p.rect(x, y, 2, h, '#14151c');
  const rows: number[] = [];
  for (let ly = y + 1; ly < y + h - 1; ly += 2) rows.push(ly);
  const tp = typing(k);
  rows.forEach((ly, i) => {
    p.px(x, ly, '#3a3f52');
    let cx = x + 3 + Math.min(CODE_IND[i % CODE_IND.length], Math.max(0, w - 10));
    const toks = CODE_TOK[i % CODE_TOK.length];
    const last = i === rows.length - 1;
    // a última linha perde `cut` px do fim, para o cursor andar
    let budget = last ? toks.reduce((a, [n]) => a + n + 1, 0) - 1 - Math.min(tp.cut, 6) : Infinity;
    for (const [len, c] of toks) {
      const shown = Math.min(len, budget, x + w - 1 - cx);
      if (shown <= 0) break;
      p.rect(cx, ly, shown, 1, SYNTAX[c]);
      cx += shown + 1;
      budget -= shown + 1;
    }
    if (last && tp.cursor && cx - 1 < x + w - 1) p.px(cx - 1, ly, '#e9ecf2');
  });
};

/** Feed de rede social (tela vertical ou tablet): os posts rolam 1 px por quadro e o laço fecha sem salto. */
const FEED_IMG = ['#6aa5ec', PAL.gold.base, '#58b97a', '#d2589a', '#a06cf5', '#f59a3c', '#3fd0e8'];

const screenFeed: ScreenPainter = (p, x, y, w, h, k = 0) => {
  const f = frameOf(k);
  p.rect(x, y, w, h, '#d6dbe6');
  const top = y + 2;
  const x1 = x + w - 1;
  const y1 = y + h - 1;
  // um post a cada 7 px (= número de quadros): no quadro 7 tudo volta ao lugar do 0
  for (let i = -1; top + i * 7 - f <= y1; i++) {
    const cy = top + 1 + i * 7 - f;
    const n = ((i % 7) + 7) % 7;
    clipRect(p, x + 1, cy, w - 2, 6, '#f6f7f9', x, top, x1, y1);
    clipRect(p, x + 2, cy + 1, 2, 1, KPI[n % 4], x, top, x1, y1);
    clipRect(p, x + 5, cy + 1, Math.max(1, Math.min(5, w - 7)), 1, '#55585f', x, top, x1, y1);
    clipRect(p, x + 2, cy + 3, w - 4, 2, FEED_IMG[n], x, top, x1, y1);
  }
  p.rect(x, y, w, 2, '#4a78c9');
  p.rect(x + 1, y, Math.min(4, w - 2), 1, '#e9ecf2');
};

/** Chamada de vídeo (modo orador): quem fala ocupa a tela, a sua câmera fica no canto; a boca mexe. */
const SKIN = ['#f0c8a0', '#c68a5e', '#8d5a3b', '#e5b48a'];
const TALK = [0, 1, 0, 1, 1, 0, 1];

const screenVideo: ScreenPainter = (p, x, y, w, h, k = 0) => {
  const f = frameOf(k);
  p.rect(x, y, w, h, '#2f3a4a');
  p.rect(x, y, w, 1, '#3a4658');
  // quem está falando: cabeça 4×4, cabelo, ombros até embaixo e a borda verde de quem fala
  const cx = x + Math.floor(w / 2) - 3;
  const hy = y + Math.max(2, Math.floor(h / 2) - 3);
  p.rect(cx, hy - 1, 4, 2, '#3b2a22');
  p.rect(cx, hy + 1, 4, 3, SKIN[1]);
  p.px(cx + 1, hy + 2, '#2c2d33');
  p.px(cx + 3, hy + 2, '#2c2d33');
  if (TALK[f]) p.rect(cx + 1, hy + 3, 2, 1, '#8a3d45');
  p.rect(cx - 2, hy + 5, 8, y + h - hy - 5, '#4a78c9');
  p.rect(cx + 1, hy + 5, 2, 1, SKIN[1]);
  p.rect(x, y, 1, h, '#58d27a');
  // a sua câmera, pequena, no canto de baixo
  const sx = x + w - 5;
  const sy = y + h - 5;
  p.rect(sx, sy, 5, 5, '#3c3546');
  p.rect(sx + 2, sy + 1, 2, 2, SKIN[0]);
  p.rect(sx + 1, sy + 3, 4, 2, PAL.gold.base);
  // botão vermelho de desligar
  p.rect(x + 2, y + h - 2, 2, 1, '#e0525a');
};

/** Chat escuro (servidor de voz do gamer): ícones dos canais à esquerda e mensagens subindo. */
const CHAT_NAMES = ['#e0525a', '#58d27a', '#6aa5ec', PAL.gold.base, '#a06cf5'];
const CHAT_LEN = [5, 3, 6, 4, 2, 5, 3];

const screenChat: ScreenPainter = (p, x, y, w, h, k = 0) => {
  const f = frameOf(k);
  p.rect(x, y, w, h, '#2b2d35');
  p.rect(x, y, 3, h, '#1e1f25');
  for (let i = 0; y + 1 + i * 3 < y + h - 1; i++) p.rect(x + 1, y + 1 + i * 3, 1, 2, i === 1 ? PAL.gold.base : '#4a4d57');
  // a mensagem de baixo é a mais nova: a cada quadro chega uma e as outras sobem 2 px
  for (let i = 0; y + h - 2 - i * 2 >= y + 1; i++) {
    const ly = y + h - 2 - i * 2;
    const m = (((f - i) % 7) + 7) % 7;
    p.px(x + 4, ly, CHAT_NAMES[m % CHAT_NAMES.length]);
    p.rect(x + 6, ly, Math.min(CHAT_LEN[m], w - 7), 1, '#c9ccd6');
  }
};

/** Live: o jogo ocupa a tela, com a câmera do streamer no canto, o chat à direita e o "ao vivo" piscando. */
const screenStream: ScreenPainter = (p, x, y, w, h, k = 0) => {
  const f = frameOf(k);
  const cw = Math.min(8, Math.floor(w / 4));
  screenGame(p, x, y, w - cw, h, k);
  p.rect(x + 1, y + h - 6, 6, 5, '#3a3f4c');
  p.rect(x + 3, y + h - 5, 2, 2, SKIN[0]);
  p.rect(x + 2, y + h - 3, 4, 2, '#a06cf5');
  if (f < 4) p.rect(x + 1, y + 3, 2, 1, '#e0525a');
  const cx = x + w - cw;
  p.rect(cx, y, cw, h, '#17181f');
  for (let i = 0; y + h - 2 - i * 2 >= y + 1; i++) {
    const ly = y + h - 2 - i * 2;
    const m = (((f - i) % 7) + 7) % 7;
    p.px(cx + 1, ly, CHAT_NAMES[m % CHAT_NAMES.length]);
    p.rect(cx + 3, ly, Math.min(CHAT_LEN[m] - 1, cw - 4), 1, '#9da2aa');
  }
};

/** Gráfico de velas (bolsa): a vela da ponta muda a cada quadro e a linha do preço acompanha. */
const TRADE_LAST = [0, 1, 2, 1, -1, -2, -1];

function tradeScreen(seed: number): ScreenPainter {
  return (p, x, y, w, h, k = 0) => {
    const f = frameOf(k);
    p.rect(x, y, w, h, '#10151d');
    for (let gy = y + 2; gy < y + h - 1; gy += 4) for (let gx = x + 1; gx < x + w - 1; gx += 2) p.px(gx, gy, '#1a2230');
    const n = Math.floor((w - 2) / 3);
    let price = Math.floor(h / 2);
    let lastY = 0;
    for (let j = 0; j < n; j++) {
      const up = noise(j, seed, 1) > 0.42;
      const body = 1 + Math.floor(noise(j, seed, 2) * 3);
      const drift = up ? -1 : 1;
      const live = j === n - 1 ? TRADE_LAST[f] : 0;
      price = Math.max(2, Math.min(h - 4, price + drift + (j % 4 === 3 ? -1 : 0)));
      const top = y + price - live;
      const bx = x + 1 + j * 3;
      const c = up ? '#3fbf75' : '#e0525a';
      p.rect(bx + 1, Math.max(y + 1, top - 1), 1, Math.min(body + 2, y + h - 1 - Math.max(y + 1, top - 1)), mix(c, '#10151d', 0.35));
      p.rect(bx, top, 2, Math.min(body, y + h - 1 - top), c);
      lastY = top;
    }
    for (let gx = x + 1; gx < x + w - 1; gx += 2) p.px(gx, lastY, PAL.gold.base);
  };
}
const screenTrade = tradeScreen(3);
const screenTrade2 = tradeScreen(11);

/**
 * Corrida nas três telas do simulador: uma estrada só, que continua de uma tela para a outra (`part`:
 * -1 esquerda, 0 meio, 1 direita); as faixas da pista andam a cada quadro.
 */
function screenRace(part: -1 | 0 | 1): ScreenPainter {
  return (p, x, y, w, h, k = 0) => {
    const f = frameOf(k);
    const hor = y + Math.floor(h * 0.4);
    p.rect(x, y, w, hor - y, '#7fb2e8');
    p.rect(x, hor, w, y + h - hor, '#4f9a55');
    // morros no horizonte, contínuos entre as telas
    for (let i = 0; i < w; i++) {
      const g = i + part * w;
      const hh = 1 + (Math.abs(((g + 40) % 14) - 7) < 3 ? 1 : 0);
      p.rect(x + i, hor - hh, 1, hh, '#3e8247');
    }
    const rows = y + h - 1 - hor;
    for (let ry = hor; ry < y + h; ry++) {
      const t = rows ? (ry - hor) / rows : 1;
      const half = 0.5 + t * w * 0.95;
      for (let i = 0; i < w; i++) {
        const g = i + 0.5 - w / 2 + part * w;
        const a = Math.abs(g);
        if (a > half) continue;
        let c = '#55585f';
        // zebra vermelha e branca nas bordas, andando para a frente
        if (a > half - 1.5 && t > 0.15) c = Math.floor((ry - hor) * 0.8 + 7 - f) % 2 ? '#e9ecf2' : '#e0525a';
        // faixa do meio, tracejada
        else if (a < 0.6 && Math.floor((ry - hor) / 2 + 7 - f) % 2 === 0) c = '#f2d95c';
        p.px(x + i, ry, c);
      }
    }
  };
}

/** Programa de design: barras de ferramentas, prancheta clara com formas e o cursor passeando. */
const CURSOR = [
  [0, 0],
  [2, 0],
  [3, 1],
  [4, 2],
  [3, 3],
  [1, 2],
  [0, 1],
];

const screenDesign: ScreenPainter = (p, x, y, w, h, k = 0) => {
  const f = frameOf(k);
  p.rect(x, y, w, h, '#2f323b');
  p.rect(x, y, w, 1, '#3a3e49');
  p.rect(x, y + 1, 3, h - 1, '#26282f');
  for (let i = 0; y + 3 + i * 2 < y + h - 1; i++) p.px(x + 1, y + 3 + i * 2, i === 1 ? PAL.gold.base : '#8a909c');
  p.rect(x + w - 4, y + 1, 4, h - 1, '#26282f');
  ['#e0525a', PAL.gold.base, '#4a78c9', '#58b97a'].forEach((c, i) => {
    if (y + 3 + i * 2 < y + h - 1) p.rect(x + w - 3, y + 3 + i * 2, 2, 1, c);
  });
  const ax = x + 5;
  const ay = y + 2;
  const aw = w - 11;
  const ah = h - 4;
  p.rect(ax, ay, aw, ah, '#f1ede2');
  p.ellipse(ax + 2, ay + 2, 6, 6, PAL.gold.base);
  const rx = ax + aw - 9;
  p.rect(rx, ay + 3, 6, 5, '#4a78c9');
  // seleção em volta do retângulo
  p.rect(rx - 1, ay + 2, 8, 1, '#6aa5ec');
  p.rect(rx - 1, ay + 8, 8, 1, '#6aa5ec');
  p.rect(rx - 1, ay + 2, 1, 7, '#6aa5ec');
  p.rect(rx + 6, ay + 2, 1, 7, '#6aa5ec');
  p.rect(ax + 2, ay + ah - 4, aw - 5, 1, '#55585f');
  p.rect(ax + 2, ay + ah - 2, aw - 10, 1, '#9da2aa');
  // cursor (setinha escura)
  const [dx, dy] = CURSOR[f];
  const cx = ax + Math.floor(aw / 2) - 1 + dx;
  const cy = ay + Math.floor(ah / 2) - 1 + dy;
  p.rect(cx, cy, 1, 3, '#15161a');
  p.px(cx + 1, cy + 1, '#15161a');
  p.px(cx + 2, cy + 2, '#15161a');
};

/** Programa de música: transporte, faixas com clipes coloridos e a agulha andando. */
const DAW: [string, [number, number][]][] = [
  ['#e0525a', [[0, 6], [8, 5], [15, 7]]],
  ['#f59a3c', [[2, 7], [11, 4], [17, 6]]],
  ['#6aa5ec', [[0, 3], [4, 3], [8, 3], [12, 3], [16, 3], [20, 3]]],
  ['#a06cf5', [[1, 10], [13, 9]]],
  ['#58b97a', [[5, 6], [14, 8]]],
];

const screenDaw: ScreenPainter = (p, x, y, w, h, k = 0) => {
  const f = frameOf(k);
  p.rect(x, y, w, h, '#1e2029');
  p.rect(x, y, w, 2, '#2a2d38');
  p.rect(x + 1, y, 1, 2, '#58d27a');
  p.px(x + 2, y, '#58d27a');
  p.rect(x + w - 6, y, 4, 1, '#3fd0e8');
  const lanes = Math.max(1, Math.floor((h - 2) / 3));
  for (let i = 0; i < lanes; i++) {
    const ly = y + 3 + i * 3;
    if (ly + 1 > y + h - 1) break;
    const [c, clips] = DAW[i % DAW.length];
    p.rect(x, ly, 2, 2, c);
    for (const [s0, len] of clips) {
      const cx = x + 3 + s0;
      if (cx >= x + w - 1) continue;
      p.rect(cx, ly, Math.min(len, x + w - 1 - cx), 2, mix(c, '#1e2029', 0.25));
      p.rect(cx, ly, Math.min(len, x + w - 1 - cx), 1, c);
    }
  }
  const ph = x + 3 + ((f * 3) % Math.max(1, w - 4));
  p.rect(ph, y + 2, 1, h - 2, '#f4f6fb');
};

/** Tela de fósforo verde do computador retrô: texto e o prompt sendo digitado. */
const screenRetro: ScreenPainter = (p, x, y, w, h, k = 0) => {
  p.rect(x, y, w, h, '#0b1a0f');
  const G = '#4fd36a';
  const D = '#2f8a44';
  const lens = [w - 4, w - 7, w - 5, w - 9];
  const rows: number[] = [];
  for (let ly = y + 1; ly < y + h - 2; ly += 2) rows.push(ly);
  rows.slice(0, -1).forEach((ly, i) => p.rect(x + 1, ly, Math.max(2, lens[i % lens.length]), 1, i % 2 ? D : G));
  const ly = rows[rows.length - 1] ?? y + 1;
  const tp = typing(k);
  p.px(x + 1, ly, G);
  const len = Math.max(1, Math.min(6, w - 6) - Math.min(4, tp.cut));
  p.rect(x + 3, ly, len, 1, G);
  if (tp.cursor) p.rect(x + 4 + len, ly, 2, 1, G);
};

/** Planilha: barra verde do programa, grade e a célula selecionada andando. */
const SHEET_SEL = [
  [0, 0],
  [1, 0],
  [1, 1],
  [2, 1],
  [2, 2],
  [1, 2],
  [0, 1],
];

const screenSheet: ScreenPainter = (p, x, y, w, h, k = 0) => {
  const f = frameOf(k);
  p.rect(x, y, w, h, '#f4f6f8');
  p.rect(x, y, w, 2, '#2f7d4f');
  p.rect(x + 1, y, 3, 1, '#9fd8b4');
  p.rect(x, y + 2, w, 1, '#d5dae2');
  p.rect(x, y + 2, 2, h - 2, '#e3e7ed');
  for (let cx = x + 2; cx < x + w; cx += 5) p.rect(cx, y + 2, 1, h - 2, '#d5dae2');
  for (let ry = y + 4; ry < y + h; ry += 2) p.rect(x + 2, ry, w - 2, 1, '#e3e7ed');
  for (let r = 0; y + 5 + r * 2 < y + h; r++) {
    for (let c = 0; x + 3 + c * 5 < x + w - 1; c++) {
      const len = 1 + Math.floor(noise(c, r, 7) * 3);
      p.rect(x + 3 + c * 5 + (4 - len), y + 5 + r * 2, Math.min(len, x + w - 1 - (x + 3 + c * 5 + (4 - len))), 1, c === 0 ? '#55585f' : '#7a808c');
    }
  }
  const [sc, sr] = SHEET_SEL[f];
  const sx = x + 2 + sc * 5;
  const sy = y + 4 + sr * 2;
  if (sx + 5 < x + w && sy + 2 < y + h) {
    p.rect(sx, sy, 6, 1, '#2f9d5f');
    p.rect(sx, sy + 2, 6, 1, '#2f9d5f');
    p.rect(sx, sy, 1, 3, '#2f9d5f');
    p.rect(sx + 5, sy, 1, 3, '#2f9d5f');
  }
};

/** Caixa de e-mail: pastas à esquerda e a lista; no meio do ciclo chega um e-mail novo no topo. */
const screenMail: ScreenPainter = (p, x, y, w, h, k = 0) => {
  const f = frameOf(k);
  p.rect(x, y, w, h, '#f4f6f8');
  p.rect(x, y, w, 2, '#4a78c9');
  p.rect(x + 1, y, 4, 1, '#c9d8f2');
  p.rect(x, y + 2, 4, h - 2, '#e3e7ed');
  [0, 1, 2].forEach((i) => {
    if (y + 4 + i * 2 < y + h) p.rect(x + 1, y + 4 + i * 2, 2, 1, i === 0 ? '#4a78c9' : '#9da2aa');
  });
  const shift = f >= 3 ? 2 : 0;
  for (let i = 0; y + 3 + i * 2 + shift < y + h - 1; i++) {
    const ry = y + 3 + i * 2 + shift;
    const unread = i < 2;
    const len = Math.max(2, w - 8 - ((i * 3) % 5));
    if (unread) p.px(x + 5, ry, '#4a78c9');
    p.rect(x + 6, ry, len, 1, unread ? '#2c2d33' : '#9da2aa');
  }
  if (shift) {
    p.px(x + 5, y + 3, '#e0525a');
    p.rect(x + 6, y + 3, Math.max(2, w - 9), 1, '#2c2d33');
  }
};

// ---------- peças ----------

interface MonitorOpts {
  /** Moldura (padrão: plástico preto). */
  bezel?: Mat;
  /** Linhas de moldura embaixo da tela (o "queixo" do all-in-one é maior e prateado). */
  chin?: number;
  /** Material do pé. */
  stand?: Mat;
  baseW?: number;
  neckW?: number;
  /** LED de energia no queixo. */
  led?: string;
  /** Quadro da animação da tela. */
  k?: number;
  /** Sobe o painel `lift` px (pescoço mais comprido): o monitor fica por cima de um notebook na frente dele. */
  lift?: number;
  /** Sem pé: o monitor está preso num braço articulado (desenhado à parte). */
  noStand?: boolean;
}

/**
 * Monitor de frente: pé (peça própria) e painel. `x` é a borda esquerda, `y` a primeira linha do
 * tampo; a base do pé pisa no tampo e o painel fica logo acima dele.
 */
function monitor(s: Sprite, x: number, y: number, w: number, h: number, screen: ScreenPainter, opts: MonitorOpts = {}): void {
  const bezel = opts.bezel ?? PAL.plasticBlack;
  const stand = opts.stand ?? PAL.metalDark;
  const chin = opts.chin ?? 2;
  const baseW = opts.baseW ?? 12;
  const neckW = opts.neckW ?? 4;
  const lift = opts.lift ?? 0;
  const cx = x + Math.floor(w / 2);
  const bottom = y - 2 - lift;
  const top = bottom - h + 1;
  if (!opts.noStand) {
    s.piece((p) => {
      p.rect(cx - Math.floor(neckW / 2), bottom + 1, neckW, 3 + lift, stand.base);
      p.rect(cx - Math.floor(baseW / 2), bottom + 4 + lift, baseW, 2, stand.light);
      p.rect(cx - Math.floor(baseW / 2), bottom + 4 + lift, baseW, 1, stand.hi);
    });
  }
  s.piece((p) => {
    p.rrect(x, top, w, h, bezel.base, 1);
    p.rect(x + 1, top, w - 2, 1, bezel.hi);
    if (chin > 2) {
      // all-in-one: vidro preto em volta da tela e queixo de alumínio
      p.rect(x + 1, top + 1, w - 2, h - 1 - chin, PAL.plasticBlack.dark);
      screen(p, x + 2, top + 2, w - 4, h - 3 - chin, opts.k ?? 0);
      p.rect(x + 1, bottom - chin + 1, w - 2, 1, bezel.hi);
    } else {
      screen(p, x + 1, top + 1, w - 2, h - 1 - chin, opts.k ?? 0);
      p.rect(x + 1, bottom - chin + 1, w - 2, chin, bezel.light);
    }
    if (opts.led) p.px(cx, bottom, opts.led);
  });
}

type KeyStyle = 'light' | 'dark' | 'rgb' | 'white';

/** Teclado de `w × 5` px: três fileiras de teclas de 1 px e a barra de espaço. `k` desloca as cores RGB. */
export function keyboardPiece(s: Sprite, x: number, y: number, w: number, style: KeyStyle, caseColor?: string, k = 0): void {
  const body = style === 'light' ? PAL.plasticWhite.dark : style === 'white' ? PAL.plasticWhite.base : PAL.plasticBlack.base;
  const c = caseColor ?? body;
  s.piece((p) => {
    p.rrect(x, y, w, 5, c, 1);
    for (let row = 0; row < 3; row++) {
      for (let i = 1; i < w - 1; i++) {
        if ((i + row) % 4 === 3) continue; // vão entre grupos de teclas
        let key: string;
        if (style === 'rgb') key = rgbAt(Math.floor(((i - 1) / (w - 2)) * RGB.length) % RGB.length, -k);
        else if (style === 'dark') key = PAL.plasticBlack.hi;
        else key = style === 'white' ? PAL.plasticWhite.hi : PAL.plasticWhite.light;
        p.px(x + i, y + 1 + row, key);
      }
    }
    const space = Math.max(4, Math.floor(w / 3));
    const sx = x + Math.floor((w - space) / 2);
    p.rect(sx, y + 3, space, 1, style === 'rgb' ? '#e9ecf2' : style === 'dark' ? PAL.metal.base : PAL.paper.hi);
    p.rect(x + 1, y + 4, w - 2, 1, mix(c, '#000000', 0.25));
  });
}

/** Mouse de 5 × 7 px, visto de cima. */
export function mousePiece(s: Sprite, x: number, y: number, m: Mat, wheel: string): void {
  s.piece((p) => {
    p.rrect(x, y, 5, 7, m.base, 1);
    p.rect(x + 1, y, 3, 1, m.hi);
    p.rect(x + 1, y + 1, 1, 2, m.light);
    p.px(x + 2, y + 1, wheel);
    p.px(x + 2, y + 2, wheel);
    p.rect(x + 1, y + 3, 3, 1, m.dark);
  });
}

/** Brilho do LED de energia do gabinete em cada quadro (0 = aceso, como no desenho estático). */
const LED_PULSE = [0, 0.2, 0.45, 0.65, 0.65, 0.45, 0.2];

/** Gabinete com lateral de vidro e três fans RGB. 11 × 21 px; `y` é a linha de cima. `k` = quadro (cores e LED). */
function tower(s: Sprite, x: number, y: number, k = 0): void {
  const B = PAL.plasticBlack;
  s.piece((p) => {
    p.rrect(x, y, 11, 21, B.base, 1);
    p.rect(x + 1, y, 9, 1, B.hi);
    p.rect(x + 1, y + 2, 9, 17, B.dark);
    p.rect(x + 1, y + 19, 9, 1, B.light);
    const fans = [rgbAt(6, k), rgbAt(4, k), rgbAt(6, k)];
    fans.forEach((c, i) => {
      const fy = y + 3 + i * 5;
      p.ellipse(x + 3, fy, 5, 5, c);
      p.px(x + 5, fy + 2, B.dark);
      p.px(x + 4, fy + 2, mix(c, '#ffffff', 0.45));
      p.px(x + 6, fy + 2, mix(c, '#000000', 0.3));
    });
    // LED de energia pulsando e a fita RGB andando com os fans
    p.px(x + 8, y + 1, mix('#f4f6fb', B.dark, LED_PULSE[k % LED_PULSE.length]));
    p.px(x + 2, y + 1, rgbAt(0, k));
  });
}

interface LaptopOpts {
  /** Largura da tampa (padrão 22; a base tem 4 px a mais). */
  w?: number;
  /** Altura da tampa (padrão 14). A base fica sempre no mesmo lugar. */
  lidH?: number;
  /** Desenha as teclas no lugar do bloco de uma cor (notebook gamer: teclas RGB). */
  keyPaint?: (p: Sprite, x: number, y: number, w: number) => void;
  /** Cor do filete da dobradiça (padrão: o tom claro do material). */
  accent?: string;
  /** Material da tampa, quando é diferente da base (tablet preto numa capa de tecido). */
  lid?: Mat;
}

/** Notebook aberto, de frente: tampa com a tela e a base com teclado e touchpad. */
function laptop(s: Sprite, cx: number, y: number, m: Mat, screen: ScreenPainter, keys: string, k = 0, opts: LaptopOpts = {}): void {
  const w = opts.w ?? 22;
  const lidH = opts.lidH ?? 14;
  const x = cx - Math.floor(w / 2);
  s.piece((p) => {
    // base (trapézio: mais larga na frente)
    p.poly(
      [
        [x, y + 7],
        [x + w - 1, y + 7],
        [x + w + 1, y + 13],
        [x - 2, y + 13],
      ],
      m.light,
    );
    p.rect(x - 2, y + 13, w + 4, 1, m.dark);
    if (opts.keyPaint) opts.keyPaint(p, x + 2, y + 8, w - 4);
    else {
      p.rect(x + 2, y + 8, w - 4, 3, keys);
      for (let i = 0; i < w - 4; i += 3) p.rect(x + 2 + i, y + 8, 1, 3, mix(keys, m.light, 0.35));
    }
    p.rect(x + Math.floor((w - 6) / 2), y + 12, 6, 1, m.base);
  });
  s.piece((p) => {
    const top = y + 7 - lidH;
    const l = opts.lid ?? m;
    p.rrect(x, top, w, lidH, l.base, 1);
    p.rect(x + 1, top, w - 2, 1, l.hi);
    screen(p, x + 1, top + 1, w - 2, lidH - 3, k);
    p.rect(x + 1, y + 5, w - 2, 1, opts.accent ?? l.light);
    p.rect(x + 1, y + 6, w - 2, 1, l.dark);
  });
}

// ---------- peças dos setups da 1.15 ----------

/** Alumínio (notebook prata, suporte). */
const SILVER: Mat = { dark: PAL.metal.base, base: PAL.metal.light, light: PAL.metal.hi, hi: '#f1f3f5' };
/** Plástico escuro do notebook comum. */
const DARK_LAPTOP: Mat = { dark: PAL.plasticBlack.base, base: PAL.metalDark.light, light: PAL.metalDark.hi, hi: '#6b6e75' };
/** Notebook gamer: preto fosco. */
const GAMER_BLACK: Mat = { dark: '#121317', base: '#24252c', light: '#30313a', hi: '#474955' };
/** Capa-teclado do tablet: tecido grafite. */
const FOLIO: Mat = { dark: '#25272e', base: '#30333b', light: '#3d4049', hi: '#575b66' };
/** Plástico bege dos computadores antigos. */
const BEIGE: Mat = { dark: '#a3967a', base: '#c9bd9c', light: '#dad0b3', hi: '#e9e2cc' };

/** Teclas RGB do notebook gamer: três fileiras com o arco-íris andando, como no teclado RGB. */
function rgbKeys(k: number) {
  return (p: Sprite, x: number, y: number, w: number) => {
    p.rect(x, y, w, 3, PAL.plasticBlack.dark);
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < w; i++) {
        if ((i + row) % 4 === 3) continue;
        p.px(x + i, y + row, rgbAt(Math.floor((i / w) * RGB.length) % RGB.length, -k));
      }
    }
  };
}

/** Gabinete com lateral de vidro e três fans, no material dado (o PC gamer branco). 11 × 21 px. */
function rgbTower(s: Sprite, x: number, y: number, k: number, body: Mat, inner: string, fans: number[]): void {
  s.piece((p) => {
    p.rrect(x, y, 11, 21, body.base, 1);
    p.rect(x + 1, y, 9, 1, body.hi);
    p.rect(x + 1, y + 2, 9, 17, inner);
    p.rect(x + 1, y + 19, 9, 1, body.light);
    fans.forEach((fi, i) => {
      const c = rgbAt(fi, k);
      const fy = y + 3 + i * 5;
      p.ellipse(x + 3, fy, 5, 5, c);
      p.px(x + 5, fy + 2, inner);
      p.px(x + 4, fy + 2, mix(c, '#ffffff', 0.45));
      p.px(x + 6, fy + 2, mix(c, '#000000', 0.3));
    });
    p.px(x + 8, y + 1, mix('#3fd0e8', body.base, LED_PULSE[k % LED_PULSE.length]));
  });
}

/** Gabinete "aquário" (vidro na frente e no lado): fitas RGB nas quinas, cooler, placa de vídeo. 13 × 20 px. */
function glassTower(s: Sprite, x: number, y: number, k: number): void {
  const B = PAL.plasticBlack;
  s.piece((p) => {
    p.rrect(x, y, 13, 20, B.base, 1);
    p.rect(x + 1, y, 11, 1, B.hi);
    p.rect(x + 1, y + 2, 11, 15, '#0f1016');
    for (let i = 0; i < 15; i++) {
      p.px(x + 1, y + 2 + i, rgbAt(Math.floor(i / 3), k));
      p.px(x + 11, y + 2 + i, rgbAt(Math.floor(i / 3) + 3, k));
    }
    p.ellipse(x + 4, y + 4, 5, 5, rgbAt(5, k));
    p.ellipse(x + 5, y + 5, 3, 3, B.light);
    p.px(x + 6, y + 6, B.dark);
    p.rect(x + 3, y + 10, 8, 3, PAL.metalDark.hi);
    p.rect(x + 3, y + 10, 8, 1, PAL.metal.dark);
    p.rect(x + 3, y + 13, 8, 1, rgbAt(2, k));
    p.rect(x + 2, y + 15, 9, 2, B.light);
    p.rect(x + 1, y + 17, 11, 2, B.light);
    p.px(x + 10, y + 18, mix('#f4f6fb', B.dark, LED_PULSE[k % LED_PULSE.length]));
  });
}

/** Gabinete de escritório: frente lisa, duas baias, botão e o LED de disco piscando. 9 × 18 px. */
const HDD = [0, 1, 0, 0, 1, 1, 0];

function officeTower(s: Sprite, x: number, y: number, k: number): void {
  const M = PAL.metalDark;
  s.piece((p) => {
    p.rrect(x, y, 9, 18, M.light, 1);
    p.rect(x + 1, y, 7, 1, M.hi);
    p.rect(x + 2, y + 3, 5, 2, M.dark);
    p.rect(x + 2, y + 3, 5, 1, M.base);
    p.rect(x + 2, y + 6, 5, 1, M.dark);
    p.ellipse(x + 3, y + 9, 3, 3, PAL.metal.base);
    p.px(x + 4, y + 10, PAL.metal.hi);
    p.px(x + 6, y + 9, '#58d27a');
    p.px(x + 6, y + 11, HDD[k % HDD.length] ? '#f2a73c' : M.base);
    for (let i = 0; i < 4; i++) p.rect(x + 2, y + 13 + i, 5, 1, i % 2 ? M.base : M.dark);
    p.rect(x + 1, y + 17, 7, 1, M.base);
  });
}

/** Mini PC branco deitado no tampo, com o LED azul respirando. 9 × 4 px. */
function miniPc(s: Sprite, x: number, y: number, k: number): void {
  const W = PAL.plasticWhite;
  s.piece((p) => {
    p.rrect(x, y, 9, 4, W.base, 1);
    p.rect(x + 1, y, 7, 1, W.hi);
    p.rect(x + 1, y + 3, 7, 1, W.dark);
    p.px(x + 2, y + 2, mix('#3f8ce8', W.base, LED_PULSE[k % LED_PULSE.length]));
    p.rect(x + 5, y + 2, 2, 1, W.dark);
  });
}

/** Tablet de pé num suporte de alumínio. `bottom` = última linha do tablet. */
function standTablet(s: Sprite, x: number, bottom: number, w: number, h: number, screen: ScreenPainter, k: number): void {
  const cx = x + Math.floor(w / 2);
  s.piece((p) => {
    p.rect(cx - 1, bottom - 2, 2, 3, PAL.metal.base);
    p.rect(cx - 4, bottom + 1, 8, 2, PAL.metal.light);
    p.rect(cx - 4, bottom + 1, 8, 1, PAL.metal.hi);
  });
  s.piece((p) => {
    const top = bottom - h + 1;
    p.rrect(x, top, w, h, PAL.plasticBlack.base, 1);
    p.rect(x + 1, top, w - 2, 1, PAL.plasticBlack.hi);
    screen(p, x + 1, top + 1, w - 2, h - 2, k);
  });
}

/** Notebook fechado, em pé numa dock vertical (ligado num monitor). `bottom` = linha da base da dock. */
function dockedLaptop(s: Sprite, x: number, bottom: number, k: number): void {
  s.piece((p) => {
    p.rect(x - 1, bottom - 1, 7, 2, PAL.plasticBlack.light);
    p.rect(x - 1, bottom - 1, 7, 1, PAL.plasticBlack.hi);
    p.px(x + 4, bottom, LED_PULSE[k % LED_PULSE.length] > 0.4 ? PAL.plasticBlack.light : '#58d27a');
  });
  s.piece((p) => {
    p.rrect(x, bottom - 16, 5, 15, SILVER.base, 1);
    p.rect(x + 1, bottom - 16, 3, 1, SILVER.hi);
    p.rect(x + 1, bottom - 15, 1, 13, SILVER.light);
    p.rect(x + 3, bottom - 15, 1, 13, SILVER.dark);
  });
}

/** Microfone num braço articulado preso na borda de trás do tampo, com o LED de "no ar". */
function micArm(s: Sprite, x: number, y: number, k: number): void {
  const B = PAL.plasticBlack;
  s.piece((p) => {
    p.rect(x, y - 1, 3, 4, B.light);
    p.rect(x + 1, y - 11, 2, 10, PAL.metalDark.hi);
    p.line(x + 1, y - 11, x - 6, y - 17, PAL.metalDark.hi);
    p.line(x + 2, y - 11, x - 5, y - 17, PAL.metalDark.hi);
    p.rect(x - 7, y - 17, 2, 2, PAL.metalDark.hi);
  });
  s.piece((p) => {
    const mx = x - 9;
    const my = y - 15;
    p.rrect(mx, my, 5, 9, B.base, 1);
    p.rect(mx + 1, my + 1, 3, 5, PAL.metal.dark);
    for (let i = 0; i < 3; i++) p.rect(mx + 1, my + 2 + i * 2, 3, 1, PAL.metalDark.light);
    p.px(mx + 2, my + 7, (k % SETUP_FRAMES) < 4 ? '#e0525a' : B.light);
  });
}

/** Ring light num pedestal: o aro aceso e o vão do meio vazado. `cx` = centro; o pé pisa no tampo. */
function ringLight(s: Sprite, cx: number, y: number): void {
  s.piece((p) => {
    p.rect(cx - 3, y + 2, 7, 2, PAL.metalDark.light);
    p.rect(cx - 3, y + 2, 7, 1, PAL.metalDark.hi);
    p.rect(cx, y - 13, 1, 15, PAL.metalDark.hi);
  });
  s.piece((p) => {
    const top = y - 24;
    p.ellipse(cx - 5, top, 11, 11, '#e9ecf2');
    p.ellipse(cx - 4, top + 1, 9, 9, '#fbfbf6');
    p.ellipse(cx - 3, top + 2, 7, 7, null);
    p.px(cx, top + 10, PAL.metalDark.hi);
  });
}

/** Webcam presa em cima do monitor, com o LED vermelho piscando na live. */
function webcam(s: Sprite, cx: number, top: number, k: number): void {
  s.piece((p) => {
    p.rrect(cx - 3, top - 2, 7, 3, PAL.plasticBlack.base, 1);
    p.px(cx, top - 1, '#4a78c9');
    p.px(cx + 2, top - 1, (k % SETUP_FRAMES) < 4 ? '#e0525a' : PAL.plasticBlack.light);
  });
}

/** Caixa de som de estúdio (monitor de áudio): tweeter e woofer, que pulsa com a música. 7 × 11 px. */
const BEAT = [0, 1, 0, 1, 1, 0, 1];

function speaker(s: Sprite, x: number, bottom: number, k: number): void {
  const B = PAL.plasticBlack;
  s.piece((p) => {
    const top = bottom - 10;
    p.rrect(x, top, 7, 11, B.base, 1);
    p.rect(x + 1, top, 5, 1, B.hi);
    p.ellipse(x + 2, top + 2, 3, 3, PAL.metal.dark);
    p.px(x + 3, top + 3, B.dark);
    p.ellipse(x + 1, top + 5, 5, 5, BEAT[k % BEAT.length] ? '#5a5e6a' : PAL.metalDark.hi);
    p.ellipse(x + 2, top + 6, 3, 3, B.dark);
    p.px(x + 3, top + 7, BEAT[k % BEAT.length] ? PAL.gold.base : PAL.metal.base);
  });
}

/** Teclado musical (controlador): botões em cima e as teclas brancas e pretas; uma tecla é tocada por quadro. */
const PLAY = [-1, 4, 9, 6, 13, 2, 11];

function midiKeys(s: Sprite, x: number, y: number, w: number, k: number): void {
  const B = PAL.plasticBlack;
  s.piece((p) => {
    p.rrect(x, y, w, 7, B.base, 1);
    p.rect(x + 1, y, w - 2, 1, B.hi);
    for (let i = 0; i < 4; i++) p.px(x + 5 + i * 2, y + 1, i === 1 ? PAL.gold.base : PAL.metal.base);
    p.rect(x + 1, y + 3, 1, 3, PAL.metal.dark);
    p.rect(x + 3, y + 3, 1, 3, PAL.metal.dark);
    const kx = x + 5;
    const kw = w - 6;
    p.rect(kx, y + 3, kw, 3, '#f1ede2');
    const played = PLAY[k % PLAY.length];
    for (let i = 0; i < kw; i += 2) {
      if (i / 2 === played) p.rect(kx + i, y + 3, 2, 3, '#b8cfe8');
      p.rect(kx + i + 1, y + 3, 1, 3, '#b8b2a5');
    }
    // teclas pretas: entre as brancas 1-2, 2-3, 4-5, 5-6 e 6-7 de cada oitava (7 brancas = 14 px)
    for (let i = 0; i < kw; i++) {
      const pos = i % 14;
      if ([1, 3, 7, 9, 11].includes(pos)) p.rect(kx + i, y + 3, 1, 2, B.dark);
    }
  });
}

/** Mesa digitalizadora com a caneta, que se mexe junto com o cursor da tela. */
const PEN = [
  [0, 0],
  [2, 0],
  [3, 1],
  [4, 2],
  [3, 3],
  [1, 2],
  [0, 1],
];

function penTablet(s: Sprite, x: number, y: number, k: number): void {
  const B = PAL.plasticBlack;
  s.piece((p) => {
    p.rrect(x, y, 17, 8, B.base, 1);
    p.rect(x + 1, y, 15, 1, B.hi);
    p.rect(x + 4, y + 1, 12, 6, '#2b2e37');
    for (const [cx, cy] of [
      [4, 1],
      [15, 1],
      [4, 6],
      [15, 6],
    ])
      p.px(x + cx, y + cy, '#4a4e5a');
    for (let i = 0; i < 3; i++) p.rect(x + 1, y + 2 + i * 2, 2, 1, PAL.metal.dark);
  });
  s.piece((p) => {
    const [dx, dy] = PEN[k % PEN.length];
    const tx = x + 8 + dx;
    const ty = y + 3 + dy;
    p.line(tx, ty, tx + 4, ty - 5, PAL.metal.base);
    p.line(tx + 1, ty, tx + 5, ty - 5, PAL.metal.light);
    p.px(tx + 4, ty - 5, PAL.metalDark.hi);
    p.px(tx, ty, PAL.metal.hi);
  });
}

/** Volante de simulador preso na borda da frente do tampo; o marcador de cima vira um pouco a cada quadro. */
const STEER = [0, 1, 2, 1, 0, -1, -1];

function steeringWheel(s: Sprite, cx: number, y: number, k: number): void {
  const B = PAL.plasticBlack;
  const R = PAL.metalDark;
  // base presa na mesa, atrás do volante
  s.piece((p) => {
    p.rect(cx - 5, y + 11, 11, 4, B.light);
    p.rect(cx - 5, y + 11, 11, 1, B.hi);
    p.rect(cx - 3, y + 13, 7, 1, B.base);
  });
  s.piece((p) => {
    // aro de 2 px com o vão do meio vazado (a mesa aparece por dentro)
    p.ellipse(cx - 7, y + 1, 15, 11, R.hi);
    p.ellipse(cx - 6, y + 2, 13, 9, R.light);
    p.ellipse(cx - 5, y + 3, 11, 7, null);
    // raios e o miolo
    p.rect(cx - 5, y + 6, 4, 1, R.light);
    p.rect(cx + 2, y + 6, 4, 1, R.light);
    p.rect(cx, y + 8, 1, 2, R.light);
    p.rect(cx - 2, y + 5, 5, 3, B.base);
    p.rect(cx - 1, y + 6, 3, 1, '#e0525a');
    // marcador vermelho do topo do aro (vira um pouco com a curva)
    p.px(cx + STEER[k % STEER.length], y + 1, '#e0525a');
  });
}

/** Monitor curvo: as pontas do painel ficam mais altas e mais baixas que o meio (a curva vista de frente). */
function curvedMonitor(s: Sprite, x: number, y: number, w: number, h: number, screen: ScreenPainter, opts: MonitorOpts = {}): void {
  const bezel = PAL.plasticBlack;
  const stand = opts.stand ?? PAL.metalDark;
  const baseW = opts.baseW ?? 14;
  const neckW = opts.neckW ?? 4;
  const cx = x + Math.floor(w / 2);
  const bottom = y - 2;
  const top = bottom - h + 1;
  s.piece((p) => {
    p.rect(cx - Math.floor(neckW / 2), bottom + 1, neckW, 3, stand.base);
    p.rect(cx - Math.floor(baseW / 2), bottom + 4, baseW, 2, stand.light);
    p.rect(cx - Math.floor(baseW / 2), bottom + 4, baseW, 1, stand.hi);
  });
  s.piece((p) => {
    p.rrect(x, top, w, h, bezel.base, 1);
    screen(p, x + 1, top + 1, w - 2, h - 3, opts.k ?? 0);
    p.rect(x + 1, bottom - 1, w - 2, 2, bezel.light);
    p.rect(x + 1, top, w - 2, 1, bezel.hi);
    const e1 = Math.max(3, Math.floor(w / 9));
    const e2 = Math.max(e1 + 2, Math.floor(w / 3.2));
    for (let i = 1; i < w - 1; i++) {
      const d = i >= e2 && i < w - e2 ? 2 : i >= e1 && i < w - e1 ? 1 : 0;
      if (!d) continue;
      const X = x + i;
      for (let j = 0; j < d; j++) {
        p.px(X, top + j, null);
        p.px(X, bottom - j, null);
      }
      p.px(X, top + d, bezel.hi);
      p.rect(X, bottom - d - 1, 1, 2, bezel.light);
    }
    if (opts.led) p.px(cx, bottom - 3, opts.led);
  });
}

/** Gabinete de mesa bege (deitado), com a fenda do disquete e o LED. `top` = linha de cima. */
function retroCase(s: Sprite, x: number, top: number, w: number, k: number): void {
  const C = BEIGE;
  s.piece((p) => {
    p.rrect(x, top, w, 6, C.light, 1);
    p.rect(x + 1, top, w - 2, 1, C.hi);
    p.rect(x + 3, top + 2, 9, 2, C.dark);
    p.rect(x + 4, top + 2, 7, 1, '#6f6552');
    p.rect(x + w - 9, top + 2, 3, 2, C.base);
    p.px(x + w - 4, top + 2, '#58d27a');
    p.px(x + w - 4, top + 3, HDD[k % HDD.length] ? '#f2a73c' : C.dark);
    p.rect(x + 1, top + 5, w - 2, 1, C.dark);
  });
}

/** Monitor de tubo bege: moldura grossa, vidro de cantos arredondados, botão e LED embaixo. */
function crt(s: Sprite, x: number, bottom: number, w: number, h: number, k: number): void {
  const C = BEIGE;
  s.piece((p) => {
    const top = bottom - h + 1;
    p.rrect(x, top, w, h, C.base, 2);
    p.rect(x + 2, top, w - 4, 1, C.hi);
    p.rrect(x + 2, top + 2, w - 4, h - 6, C.dark, 1);
    p.rrect(x + 3, top + 3, w - 6, h - 8, '#0b1a0f', 2);
    screenRetro(p, x + 4, top + 4, w - 8, h - 10, k);
    p.rect(x + 2, bottom - 2, 4, 1, C.dark);
    p.px(x + w - 4, bottom - 2, '#58d27a');
    p.rect(x + w - 8, bottom - 2, 2, 1, C.light);
    p.rect(x + 1, bottom, w - 2, 1, C.dark);
  });
}

// ---------- setups ----------

/** Desenha o setup sobre o tampo; `k` = quadro da animação (0 = estático). */
type SetupPainter = (s: Sprite, spot: SetupSpot, k: number) => void;

const SETUPS: Record<string, SetupPainter> = {
  /** Padrão: o monitor, o teclado claro e o mouse da mesa de antes do visual v2. */
  monitor(s, spot, k) {
    const x = fit(spot, 26, 2);
    monitor(s, x, spot.y, 26, 17, screenWork, { k });
    keyboardPiece(s, x + 2, spot.y + 7, 18, 'light');
    mousePiece(s, x + 22, spot.y + 6, PAL.plasticWhite, PAL.metal.dark);
  },
  /** PC gamer: ultrawide, gabinete com fans RGB e teclado RGB. */
  gamer(s, spot, k) {
    const total = 40 + 2 + 11;
    const x = fit(spot, total, 1);
    monitor(s, x, spot.y, 40, 16, screenGame, { baseW: 16, led: rgbAt(0, k), k });
    tower(s, x + 42, spot.y - 9, k);
    keyboardPiece(s, x + 7, spot.y + 7, 20, 'rgb', undefined, k);
    mousePiece(s, x + 30, spot.y + 6, PAL.plasticBlack, rgbAt(4, k));
  },
  /** Dois monitores lado a lado. */
  dual(s, spot, k) {
    const x = fit(spot, 45, 1);
    monitor(s, x, spot.y, 22, 15, screenWork, { baseW: 10, k });
    monitor(s, x + 23, spot.y, 22, 15, screenChart, { baseW: 10, k });
    keyboardPiece(s, x + 11, spot.y + 7, 18, 'dark');
    mousePiece(s, x + 32, spot.y + 6, PAL.plasticBlack, PAL.metal.base);
  },
  /** Notebook prata genérico (sem logo). */
  laptop_silver(s, spot, k) {
    const x = fit(spot, 28, 2);
    laptop(s, x + 14, spot.y + 1, { dark: PAL.metal.base, base: PAL.metal.light, light: PAL.metal.hi, hi: '#f1f3f5' }, screenWindow, PAL.metalDark.light, k);
  },
  /** All-in-one genérico: tela grande com queixo de alumínio, teclado e mouse brancos. */
  aio(s, spot, k) {
    const x = fit(spot, 28, 2);
    monitor(s, x, spot.y, 28, 20, screenWallpaper, { bezel: { dark: PAL.metal.base, base: PAL.metal.light, light: PAL.metal.hi, hi: '#f1f3f5' }, chin: 4, stand: PAL.metal, baseW: 12, neckW: 6, k });
    keyboardPiece(s, x + 3, spot.y + 8, 16, 'white');
    mousePiece(s, x + 22, spot.y + 6, PAL.plasticWhite, PAL.metal.base);
  },
  /** Notebook comum, de plástico escuro, com mouse. */
  laptop(s, spot, k) {
    const x = fit(spot, 34, 2);
    laptop(s, x + 14, spot.y + 1, { dark: PAL.plasticBlack.base, base: PAL.metalDark.light, light: PAL.metalDark.hi, hi: '#6b6e75' }, screenTerminal, PAL.plasticBlack.base, k);
    mousePiece(s, x + 29, spot.y + 7, PAL.plasticBlack, PAL.metal.base);
  },
  none() {},

  // ----- 1.15: monitores e PCs -----

  /** Um monitor ultrawide com o painel de métricas. */
  ultrawide(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 46, 1);
    monitor(s, x, y, 46, 16, screenDash, { baseW: 18, k });
    keyboardPiece(s, x + 12, y + 7, 20, 'dark');
    mousePiece(s, x + 35, y + 6, PAL.plasticBlack, PAL.metal.base);
  },
  /** Três monitores lado a lado: código, métricas e gráfico. */
  triple(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 59, 1);
    monitor(s, x, y, 19, 14, screenCode, { baseW: 8, k });
    monitor(s, x + 20, y, 19, 14, screenDash, { baseW: 8, k });
    monitor(s, x + 40, y, 19, 14, screenChart, { baseW: 8, k });
    keyboardPiece(s, x + 20, y + 7, 18, 'dark');
    mousePiece(s, x + 41, y + 6, PAL.plasticBlack, PAL.metal.base);
  },
  /** Monitor deitado e um em pé (vertical), com código: o setup de programador. */
  vertical(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 43, 1);
    monitor(s, x, y, 28, 16, screenWork, { k });
    monitor(s, x + 30, y, 13, 22, screenCode, { baseW: 9, neckW: 3, k });
    keyboardPiece(s, x + 5, y + 7, 18, 'dark');
    mousePiece(s, x + 25, y + 6, PAL.plasticBlack, PAL.metal.base);
  },
  /** Dois monitores um em cima do outro, num braço articulado preso atrás do tampo. */
  stacked(s, spot, k) {
    const y = spot.y;
    const W = 30;
    const x = fit(spot, W + 4, 1);
    s.piece((p) => {
      const px0 = x + W + 1;
      p.rect(px0, y - 25, 2, 28, PAL.metalDark.light);
      p.rect(px0, y - 25, 1, 28, PAL.metalDark.hi);
      p.rect(px0 - 1, y + 1, 4, 2, PAL.metalDark.base);
      p.rect(x + W - 2, y - 9, 4, 2, PAL.metalDark.light);
      p.rect(x + W - 2, y - 22, 4, 2, PAL.metalDark.light);
    });
    monitor(s, x, y, W, 12, screenWork, { noStand: true, k });
    monitor(s, x, y - 13, W, 12, screenDash, { noStand: true, k });
    keyboardPiece(s, x + 4, y + 7, 18, 'dark');
    mousePiece(s, x + 24, y + 6, PAL.plasticBlack, PAL.metal.base);
  },
  /** Quatro telas em 2×2 num suporte de coluna: bolsa, gráficos e métricas. */
  trader(s, spot, k) {
    const y = spot.y;
    const W = 26;
    const x = fit(spot, 2 * W + 1, 1);
    s.piece((p) => {
      p.rect(x + W - 1, y - 24, 3, 25, PAL.metalDark.light);
      p.rect(x + W - 1, y - 24, 1, 25, PAL.metalDark.hi);
      p.rect(x + W - 5, y + 1, 11, 2, PAL.metalDark.base);
      p.rect(x + W - 5, y + 1, 11, 1, PAL.metalDark.light);
    });
    monitor(s, x, y, W, 12, screenTrade, { noStand: true, k });
    monitor(s, x + W + 1, y, W, 12, screenChart, { noStand: true, k });
    monitor(s, x, y - 13, W, 12, screenDash, { noStand: true, k });
    monitor(s, x + W + 1, y - 13, W, 12, screenTrade2, { noStand: true, k });
    keyboardPiece(s, x + 13, y + 7, 20, 'dark');
    mousePiece(s, x + 36, y + 6, PAL.plasticBlack, PAL.metal.base);
  },
  /** PC de escritório: gabinete preto do lado, monitor com planilha, teclado claro. */
  pc_office(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 37, 1);
    officeTower(s, x, y - 8, k);
    monitor(s, x + 11, y, 24, 16, screenSheet, { k });
    keyboardPiece(s, x + 13, y + 7, 17, 'light');
    mousePiece(s, x + 32, y + 6, PAL.plasticWhite, PAL.metal.dark);
  },
  /** Setup branco e limpo: monitor branco com e-mail, mini PC, teclado e mouse brancos. */
  mini_pc(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 41, 1);
    monitor(s, x, y, 30, 17, screenMail, { bezel: PAL.plasticWhite, stand: PAL.plasticWhite, baseW: 12, k });
    miniPc(s, x + 32, y, k);
    keyboardPiece(s, x + 5, y + 7, 18, 'white');
    mousePiece(s, x + 26, y + 6, PAL.plasticWhite, PAL.metal.base);
  },

  // ----- 1.15: notebooks e tablet -----

  /** Notebook prata com um tablet de pé ao lado, como segunda tela (chamada de vídeo). */
  laptop_tablet(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 45, 1);
    laptop(s, x + 13, y + 1, SILVER, screenWindow, PAL.metalDark.light, k);
    standTablet(s, x + 27, y + 3, 18, 13, screenVideo, k);
  },
  /** Notebook na frente e um monitor ultrawide em cima dele (pescoço alto). */
  laptop_ultrawide(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 44, 1);
    monitor(s, x, y, 44, 14, screenDash, { lift: 5, baseW: 16, k });
    laptop(s, x + 22, y + 1, SILVER, screenWindow, PAL.metalDark.light, k);
    mousePiece(s, x + 38, y + 7, PAL.plasticWhite, PAL.metal.base);
  },
  /** Notebook na frente e dois monitores em cima dele. */
  laptop_dual(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 45, 1);
    monitor(s, x, y, 22, 14, screenWork, { lift: 5, baseW: 10, k });
    monitor(s, x + 23, y, 22, 14, screenChart, { lift: 5, baseW: 10, k });
    laptop(s, x + 22, y + 1, DARK_LAPTOP, screenTerminal, PAL.plasticBlack.base, k);
    mousePiece(s, x + 38, y + 7, PAL.plasticBlack, PAL.metal.base);
  },
  /** Monitor com teclado e mouse e o notebook aberto ao lado. */
  laptop_monitor(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 54, 1);
    monitor(s, x, y, 26, 17, screenDash, { k });
    keyboardPiece(s, x + 1, y + 8, 17, 'light');
    mousePiece(s, x + 20, y + 7, PAL.plasticWhite, PAL.metal.dark);
    laptop(s, x + 41, y + 2, SILVER, screenWindow, PAL.metalDark.light, k);
  },
  /** Notebook erguido num suporte de alumínio, com teclado e mouse soltos na frente. */
  laptop_stand(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 34, 2);
    const cx = x + 13;
    laptop(s, cx, y - 7, SILVER, screenWindow, PAL.metalDark.light, k);
    s.piece((p) => {
      // bandeja embaixo da base e duas hastes em V até o tampo
      p.rect(cx - 12, y + 7, 25, 1, SILVER.light);
      for (const [x0, x1] of [
        [cx - 10, cx - 7],
        [cx + 10, cx + 7],
      ]) {
        p.line(x0, y + 8, x1, y + 11, SILVER.base);
        p.line(x0 + (x1 > x0 ? 1 : -1), y + 8, x1 + (x1 > x0 ? 1 : -1), y + 11, SILVER.dark);
      }
    });
    keyboardPiece(s, x + 3, y + 12, 18, 'white');
    mousePiece(s, x + 24, y + 11, PAL.plasticWhite, PAL.metal.base);
  },
  /** Notebook fechado em pé na dock, ligado num ultrawide, com teclado e mouse. */
  laptop_dock(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 52, 1);
    monitor(s, x, y, 44, 15, screenCode, { baseW: 16, k });
    dockedLaptop(s, x + 47, y + 3, k);
    keyboardPiece(s, x + 12, y + 7, 20, 'dark');
    mousePiece(s, x + 35, y + 6, PAL.plasticBlack, PAL.metal.base);
  },
  /** Notebook gamer: maior, preto, filete vermelho, teclas RGB e mouse RGB. */
  laptop_gamer(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 38, 2);
    laptop(s, x + 15, y + 1, GAMER_BLACK, screenGame, PAL.plasticBlack.dark, k, { w: 26, lidH: 15, keyPaint: rgbKeys(k), accent: '#c8383c' });
    mousePiece(s, x + 32, y + 7, PAL.plasticBlack, rgbAt(2, k));
  },
  /** Tablet na capa com teclado (feed rolando) e a caneta ao lado. */
  tablet(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 27, 2);
    laptop(s, x + 11, y + 2, FOLIO, screenFeed, '#4a4e59', k, { w: 18, lidH: 13, lid: PAL.plasticBlack });
    s.piece((p) => {
      p.rect(x + 24, y + 6, 1, 9, PAL.plasticWhite.base);
      p.px(x + 24, y + 15, PAL.metal.dark);
      p.px(x + 24, y + 6, PAL.plasticWhite.hi);
    });
  },

  // ----- 1.15: gamer e streaming -----

  /** PC gamer todo branco: gabinete à esquerda, monitor e periféricos brancos com RGB. */
  gamer_white(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 50, 1);
    rgbTower(s, x, y - 9, k, PAL.plasticWhite, '#3a3f4c', [1, 5, 1]);
    monitor(s, x + 13, y, 36, 16, screenGame, { bezel: PAL.plasticWhite, stand: PAL.plasticWhite, baseW: 14, led: rgbAt(3, k), k });
    keyboardPiece(s, x + 18, y + 7, 20, 'rgb', PAL.plasticWhite.base, k);
    mousePiece(s, x + 41, y + 6, PAL.plasticWhite, rgbAt(1, k));
  },
  /** PC gamer com o monitor do jogo e uma tela vertical com o chat de voz. */
  gamer_dual(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 55, 1);
    monitor(s, x, y, 30, 16, screenGame, { baseW: 12, led: rgbAt(0, k), k });
    monitor(s, x + 31, y, 12, 20, screenChat, { baseW: 8, neckW: 3, k });
    tower(s, x + 44, y - 9, k);
    keyboardPiece(s, x + 5, y + 7, 20, 'rgb', undefined, k);
    mousePiece(s, x + 28, y + 6, PAL.plasticBlack, rgbAt(4, k));
  },
  /** PC gamer com monitor curvo e gabinete aquário. */
  gamer_curved(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 57, 1);
    curvedMonitor(s, x, y, 42, 17, screenGame, { baseW: 14, led: rgbAt(5, k), k });
    glassTower(s, x + 44, y - 8, k);
    keyboardPiece(s, x + 9, y + 7, 22, 'rgb', undefined, k);
    mousePiece(s, x + 34, y + 6, PAL.plasticBlack, rgbAt(5, k));
  },
  /** Simulador de corrida: três telas com a pista contínua e o volante preso na mesa. */
  gamer_triple(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 57, 1);
    monitor(s, x, y, 18, 13, screenRace(-1), { baseW: 8, k });
    monitor(s, x + 19, y, 19, 14, screenRace(0), { baseW: 8, led: rgbAt(0, k), k });
    monitor(s, x + 39, y, 18, 13, screenRace(1), { baseW: 8, k });
    steeringWheel(s, x + 28, y + 2, k);
  },
  /** Streamer: ring light, monitor com a live e a câmera, microfone no braço, teclado e mouse RGB. */
  stream(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 56, 1);
    ringLight(s, x + 6, y);
    monitor(s, x + 13, y, 30, 16, screenStream, { baseW: 12, k });
    webcam(s, x + 28, y - 17, k);
    micArm(s, x + 52, y, k);
    keyboardPiece(s, x + 16, y + 7, 20, 'rgb', undefined, k);
    mousePiece(s, x + 39, y + 6, PAL.plasticBlack, rgbAt(4, k));
  },

  // ----- 1.15: criativos e retrô -----

  /** Designer: monitor grande com o programa de design, teclado compacto e mesa digitalizadora. */
  designer(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 38, 2);
    monitor(s, x + 1, y, 36, 19, screenDesign, { baseW: 14, k });
    keyboardPiece(s, x, y + 8, 15, 'white');
    penTablet(s, x + 18, y + 7, k);
  },
  /** Produtor musical: caixas de estúdio dos lados, programa de música e teclado musical. */
  music(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 47, 1);
    speaker(s, x, y + 3, k);
    monitor(s, x + 9, y, 29, 15, screenDaw, { baseW: 12, k });
    speaker(s, x + 40, y + 3, k);
    midiKeys(s, x + 6, y + 8, 35, k);
  },
  /** Computador retrô: gabinete bege deitado, monitor de tubo em cima, teclado e mouse beges. */
  retro(s, spot, k) {
    const y = spot.y;
    const x = fit(spot, 34, 2);
    retroCase(s, x, y - 2, 34, k);
    crt(s, x + 5, y - 3, 24, 19, k);
    keyboardPiece(s, x + 3, y + 8, 20, 'light', BEIGE.base);
    mousePiece(s, x + 26, y + 8, BEIGE, BEIGE.dark);
  },
};

/** Ids de setup que têm desenho (devem ser os mesmos de `DESK_SETUPS`; há teste). */
export const SETUP_IDS = Object.keys(SETUPS);

/** Desenha o setup `id` sobre o tampo descrito por `spot`, no quadro `k` (0 = estático). Id desconhecido não desenha nada. */
export function paintSetup(s: Sprite, id: string | undefined, spot: SetupSpot, k = 0): void {
  SETUPS[id ?? '']?.(s, spot, ((Math.floor(k) % SETUP_FRAMES) + SETUP_FRAMES) % SETUP_FRAMES);
}
