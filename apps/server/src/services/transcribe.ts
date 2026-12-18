// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { config } from '../config';

export interface Segment {
  start: number; // segundos
  end: number;
  text: string;
}

export interface SpeakerTrack {
  speaker: string;
  /** Deslocamento (s) do início da faixa em relação ao início da reunião. */
  offset: number;
  segments: Segment[];
}

/** Trecho do arquivo original (em segundos). */
export interface Piece {
  start: number;
  end: number;
}

/** Um pedido ao Whisper: trechos de fala do arquivo original, colados um depois do outro. */
export interface Chunk {
  pieces: Piece[];
  /** Soma dos trechos (s). */
  duration: number;
}

/**
 * Como a faixa de cada pessoa vira pedidos ao Whisper.
 *
 * Antes ia a faixa inteira num pedido só. Numa reunião de 40 min o Whisper leva mais de 5 min para
 * responder, e o `fetch` do Node desiste aos 5 min ("fetch failed", HeadersTimeoutError) — mesmo com
 * um prazo maior no AbortSignal. O Whisper seguia trabalhando no pedido abandonado e a faixa seguinte
 * esperava atrás dele e também estourava: as notas falhavam sempre.
 *
 * Agora cada faixa é cortada só nos trechos com fala (o silêncio de quem estava calado fica de fora),
 * em pedidos de até `chunkMaxS` de áudio, que levam segundos cada.
 */
export const SPEECH = {
  /** Abaixo disto é silêncio (o filtro de ruído do app já deixa o silêncio bem abaixo). */
  noiseDb: -45,
  /** Silêncio mais curto que isto é pausa de respiração, não corta. */
  minSilenceS: 1,
  /** Margem antes e depois de cada fala, para não comer o começo e o fim das palavras. */
  padS: 0.4,
  /** Falas separadas por menos que isto viram um trecho só. */
  joinGapS: 1.5,
  /** Áudio máximo por pedido ao Whisper. */
  chunkMaxS: 120,
};

/** Quanto esperar o Whisper ficar pronto (carregando o modelo, reiniciando). */
const READY_WAIT_MS = 5 * 60_000;

/** Lê a saída do `ffmpeg -af silencedetect`: os silêncios e a duração total decodificada. */
export function parseSilences(stderr: string): { silences: Piece[]; duration: number | null } {
  const text = stderr.replace(/\r/g, '\n');
  const silences: Piece[] = [];
  let open: number | null = null;
  for (const m of text.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    const v = Math.max(0, Number(m[2]));
    if (!Number.isFinite(v)) continue;
    if (m[1] === 'start') open = v;
    else {
      silences.push({ start: open ?? 0, end: v });
      open = null;
    }
  }
  let duration: number | null = null;
  const times = [...text.matchAll(/time=(\d+):(\d+):([\d.]+)/g)];
  const last = times[times.length - 1];
  if (last) duration = Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
  if (!duration) {
    const head = /Duration: (\d+):(\d+):([\d.]+)/.exec(text);
    if (head) duration = Number(head[1]) * 3600 + Number(head[2]) * 60 + Number(head[3]);
  }
  if (!duration || !Number.isFinite(duration)) duration = null;
  // silêncio até o fim do arquivo
  if (open !== null) silences.push({ start: open, end: duration ?? open });
  return { silences, duration };
}

/** Onde há fala: o que sobra do arquivo tirando os silêncios. */
export function speechFrom(silences: Piece[], duration: number): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const s of [...silences].sort((a, b) => a.start - b.start)) {
    if (s.start > at) out.push({ start: at, end: Math.min(s.start, duration) });
    at = Math.max(at, s.end);
  }
  if (at < duration) out.push({ start: at, end: duration });
  return out.filter((p) => p.end - p.start > 0.05);
}

/** Junta as falas próximas, põe a margem e agrupa em pedidos de até `chunkMaxS` de áudio. */
export function planChunks(speech: Piece[], duration: number, opts = SPEECH): Chunk[] {
  const padded = speech
    .map((p) => ({ start: Math.max(0, p.start - opts.padS), end: Math.min(duration, p.end + opts.padS) }))
    .filter((p) => p.end > p.start)
    .sort((a, b) => a.start - b.start);
  const merged: Piece[] = [];
  for (const p of padded) {
    const last = merged[merged.length - 1];
    if (last && p.start - last.end < opts.joinGapS) last.end = Math.max(last.end, p.end);
    else merged.push({ ...p });
  }
  // fala contínua maior que um pedido: corta em pedaços do tamanho máximo
  const pieces: Piece[] = [];
  for (const p of merged) {
    for (let s = p.start; s < p.end; s += opts.chunkMaxS) pieces.push({ start: s, end: Math.min(p.end, s + opts.chunkMaxS) });
  }
  const chunks: Chunk[] = [];
  let cur: Chunk | null = null;
  for (const p of pieces) {
    const len = p.end - p.start;
    if (!cur || cur.duration + len > opts.chunkMaxS) {
      cur = { pieces: [], duration: 0 };
      chunks.push(cur);
    }
    cur.pieces.push(p);
    cur.duration += len;
  }
  return chunks;
}

/** Converte um instante do áudio enviado (trechos colados) para o instante no arquivo original. */
export function mapTime(chunk: Chunk, t: number): number {
  let acc = 0;
  for (const p of chunk.pieces) {
    const len = p.end - p.start;
    if (t <= acc + len) return p.start + Math.max(0, t - acc);
    acc += len;
  }
  const last = chunk.pieces[chunk.pieces.length - 1];
  return last ? last.end : t;
}

/** Erro HTTP do Whisper (ou resposta com `error`). */
export class WhisperHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Whisper respondeu ${status}: ${body.slice(0, 200)}`);
  }
}

const NETWORK_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_SOCKET']);

/** O erro em palavras, com a causa de verdade (o "fetch failed" do Node escondia tudo). */
export function describeWhisperError(e: unknown): string {
  const err = e as { code?: string; cause?: { code?: string }; message?: string } | null;
  const code = err?.code ?? err?.cause?.code;
  switch (code) {
    case 'ECONNREFUSED':
      return 'o serviço de transcrição (Whisper) não está aceitando conexões: o container "whisper" está desligado ou ainda carregando o modelo';
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'o endereço do Whisper não foi encontrado: o container "whisper" não está rodando';
    case 'ECONNRESET':
    case 'EPIPE':
    case 'UND_ERR_SOCKET':
      return 'o Whisper fechou a conexão no meio da transcrição (reiniciou ou ficou sem memória)';
    case 'ETIMEDOUT':
    case 'UND_ERR_HEADERS_TIMEOUT':
    case 'UND_ERR_BODY_TIMEOUT':
      return 'o Whisper não terminou a tempo';
  }
  if (e instanceof WhisperHttpError) return `o Whisper respondeu com erro ${e.status}: ${e.body.slice(0, 160)}`;
  return err?.message ?? String(e);
}

function isNetworkError(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  const code = err?.code ?? err?.cause?.code ?? '';
  return NETWORK_CODES.has(code) || code === 'ETIMEDOUT';
}

function request(url: URL, opts: http.RequestOptions, body: Buffer | null, timeoutMs: number): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, opts, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') }));
      res.on('error', reject);
    });
    // sem o limite de 5 min do fetch: o prazo é este, proporcional ao tamanho do trecho
    req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error('o Whisper não terminou a tempo'), { code: 'ETIMEDOUT' })));
    req.on('error', reject);
    req.end(body ?? undefined);
  });
}

/** O Whisper responde? (a página inicial do servidor do whisper.cpp) */
export async function whisperReady(base = config.whisperUrl, timeoutMs = 3000): Promise<boolean> {
  if (!base) return false;
  try {
    const r = await request(new URL(`${base.replace(/\/$/, '')}/`), { method: 'GET' }, null, timeoutMs);
    return r.status > 0 && r.status < 500;
  } catch {
    return false;
  }
}

async function waitForWhisper(base: string, maxMs: number): Promise<boolean> {
  const until = Date.now() + maxMs;
  for (;;) {
    if (await whisperReady(base)) return true;
    if (Date.now() > until) return false;
    await new Promise((r) => setTimeout(r, 5000));
  }
}

/** Manda um WAV para o `/inference` do whisper.cpp (multipart, sem passar pelo fetch). */
async function inference(base: string, wav: Buffer, name: string, timeoutMs: number): Promise<unknown> {
  const boundary = `----office-imp-${randomBytes(8).toString('hex')}`;
  const field = (k: string, v: string) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`);
  const body = Buffer.concat([
    field('response_format', 'verbose_json'),
    field('language', config.whisperLanguage),
    field('temperature', '0.0'),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: audio/wav\r\n\r\n`),
    wav,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await request(
    new URL(`${base.replace(/\/$/, '')}/inference`),
    { method: 'POST', headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': body.length } },
    body,
    timeoutMs,
  );
  if (res.status >= 400) throw new WhisperHttpError(res.status, res.text);
  let json: any;
  try {
    json = JSON.parse(res.text);
  } catch {
    throw new WhisperHttpError(res.status, `resposta que não é JSON: ${res.text.slice(0, 120)}`);
  }
  // o whisper.cpp responde 200 com {"error": "..."} quando não consegue ler o áudio
  if (json && typeof json.error === 'string') throw new WhisperHttpError(res.status, json.error);
  return json;
}

/** Até 3 tentativas: se o Whisper caiu ou está reiniciando, espera ele voltar antes de tentar de novo. */
async function inferenceWithRetry(base: string, wav: Buffer, name: string, timeoutMs: number): Promise<unknown> {
  let last: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await inference(base, wav, name, timeoutMs);
    } catch (e) {
      last = e;
      if (attempt === 3) break;
      if (isNetworkError(e)) {
        if (!(await waitForWhisper(base, READY_WAIT_MS))) break;
      } else if (e instanceof WhisperHttpError && e.status >= 500) {
        await new Promise((r) => setTimeout(r, 5000));
      } else break;
    }
  }
  throw last;
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (c: Buffer) => {
      err += c.toString('utf8');
      // o progresso do ffmpeg cresce sem parar: guarda só o fim
      if (err.length > 4_000_000) err = err.slice(-2_000_000);
    });
    p.on('error', reject);
    p.on('exit', (code) => (code === 0 ? resolve(err) : reject(new Error(`${cmd} saiu com código ${code}: ${err.trim().split('\n').pop() ?? ''}`))));
  });
}

/** Uma passada do ffmpeg pela faixa: onde há fala e quanto ela dura. */
export async function scanSpeech(file: string): Promise<{ speech: Piece[]; duration: number } | null> {
  const out = await run('ffmpeg', ['-hide_banner', '-nostdin', '-i', file, '-vn', '-af', `silencedetect=noise=${SPEECH.noiseDb}dB:d=${SPEECH.minSilenceS}`, '-f', 'null', '-']);
  const { silences, duration } = parseSilences(out);
  if (!duration) return null;
  return { speech: speechFrom(silences, duration), duration };
}

/** Recorta os trechos do pedido (colados) em WAV 16 kHz mono, o formato que o whisper.cpp lê. */
async function extractChunk(file: string, chunk: Chunk, out: string): Promise<void> {
  const whole = chunk.pieces.length === 1 && chunk.pieces[0].start === 0 && !Number.isFinite(chunk.pieces[0].end);
  const select = chunk.pieces.map((p) => `between(t,${p.start.toFixed(3)},${p.end.toFixed(3)})`).join('+');
  const filter = whole ? [] : ['-af', `aselect='${select}',asetpts=N/SR/TB`];
  await run('ffmpeg', ['-y', '-hide_banner', '-nostdin', '-loglevel', 'error', '-i', file, '-vn', ...filter, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', out]);
}

/** Frases que o Whisper inventa em trechos sem fala (vêm das legendas com que ele foi treinado). */
const HALLUCINATIONS = [/^legendas? (pela|por) comunidade amara\.org\.?$/i, /^(transcri[çc][ãa]o e )?legendas? por .{0,40}$/i, /^inscreva-se no canal.{0,40}$/i, /^subt[íi]tulos? (realizados|por) .{0,40}$/i];

/** Substituível em testes. */
export const transcriber = {
  /**
   * Transcreve a faixa de uma pessoa. `notes` recebe avisos de trechos que falharam (a transcrição
   * segue com o resto). Só lança se nada pôde ser transcrito.
   */
  async transcribeFile(file: string, notes: string[] = []): Promise<Segment[]> {
    if (!config.whisperUrl) throw new Error('Serviço de transcrição (Whisper) não configurado.');
    const base = config.whisperUrl;
    const scan = await scanSpeech(file).catch((e) => {
      console.warn('[notas] não deu para achar as falas, vai a faixa inteira:', (e as Error).message);
      return null;
    });
    const chunks: Chunk[] = scan ? planChunks(scan.speech, scan.duration) : [{ pieces: [{ start: 0, end: Infinity }], duration: Infinity }];
    // só silêncio (a pessoa ficou calada ou de microfone fechado)
    if (!chunks.length) return [];
    if (!(await waitForWhisper(base, READY_WAIT_MS))) throw new Error(describeWhisperError({ code: 'ECONNREFUSED' }));
    const out: Segment[] = [];
    let failed = 0;
    let firstError = '';
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const wav = `${file}.parte-${i + 1}.wav`;
      try {
        await extractChunk(file, chunk, wav);
        const buf = await fs.readFile(wav);
        // prazo folgado: 15× a duração do trecho, no mínimo 10 min (um trecho leva segundos)
        const timeoutMs = Number.isFinite(chunk.duration) ? Math.max(10 * 60_000, chunk.duration * 15_000) : 6 * 3600_000;
        const json = await inferenceWithRetry(base, buf, path.basename(wav), timeoutMs);
        for (const s of parseWhisper(json)) out.push({ start: mapTime(chunk, s.start), end: mapTime(chunk, s.end), text: s.text });
      } catch (e) {
        failed++;
        firstError ||= describeWhisperError(e);
        console.error(`[notas] trecho ${i + 1}/${chunks.length} de ${path.basename(file)} falhou:`, describeWhisperError(e));
      } finally {
        await fs.unlink(wav).catch(() => {});
      }
    }
    if (failed === chunks.length) throw new Error(firstError);
    if (failed) notes.push(`${failed} de ${chunks.length} trechos não foram transcritos (${firstError}).`);
    return out;
  },
};

export function parseWhisper(json: any): Segment[] {
  const segs: any[] = Array.isArray(json?.segments) ? json.segments : [];
  if (!segs.length && typeof json?.text === 'string' && json.text.trim()) return [{ start: 0, end: 0, text: json.text.trim() }];
  return segs
    .map((s) => {
      // whisper.cpp usa segundos em verbose_json; algumas versões expõem t0/t1 em centésimos
      const start = typeof s.start === 'number' ? s.start : typeof s.t0 === 'number' ? s.t0 / 100 : 0;
      const end = typeof s.end === 'number' ? s.end : typeof s.t1 === 'number' ? s.t1 / 100 : start;
      return { start, end, text: String(s.text ?? '').trim() };
    })
    .filter((s) => s.text && !/^\[.*\]$/.test(s.text) && !/^\(.*\)$/.test(s.text) && !HALLUCINATIONS.some((h) => h.test(s.text)));
}

function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h > 0 ? `${String(h).padStart(2, '0')}:` : ''}${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Intercala as falas de todas as faixas por horário, identificando quem falou. */
export function interleave(tracks: SpeakerTrack[]): string {
  const all = tracks.flatMap((t) => t.segments.map((s) => ({ speaker: t.speaker, at: t.offset + s.start, text: s.text })));
  all.sort((a, b) => a.at - b.at);
  const lines: string[] = [];
  let last: { speaker: string; at: number } | null = null;
  for (const seg of all) {
    if (last && last.speaker === seg.speaker && seg.at - last.at < 30) {
      lines[lines.length - 1] += ` ${seg.text}`;
    } else {
      lines.push(`[${clock(seg.at)}] ${seg.speaker}: ${seg.text}`);
      last = { speaker: seg.speaker, at: seg.at };
    }
    if (last) last.at = seg.at;
  }
  return lines.join('\n\n');
}

/** Resumo opcional por LLM local/compatível com a API da OpenAI (Ollama, etc.). */
export async function summarize(transcript: string): Promise<string | null> {
  if (!config.summary.url || !transcript.trim()) return null;
  const base = config.summary.url.replace(/\/$/, '');
  const url = /\/chat\/completions$/.test(base) ? base : `${base}${/\/v1$/.test(base) ? '' : '/v1'}/chat/completions`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(config.summary.key ? { authorization: `Bearer ${config.summary.key}` } : {}) },
      body: JSON.stringify({
        model: config.summary.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: 'Você resume reuniões de trabalho em português do Brasil. Responda com três seções curtas: "Resumo", "Decisões" e "Próximos passos" (com responsável quando houver). Não invente nada que não esteja na transcrição.' },
          { role: 'user', content: transcript.slice(0, 60000) },
        ],
      }),
      signal: AbortSignal.timeout(600_000),
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    return json?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}
