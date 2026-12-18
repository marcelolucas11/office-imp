// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { byteRange } from '../src/routes/admin';
import { SPEECH, describeWhisperError, mapTime, parseSilences, parseWhisper, planChunks, speechFrom, transcriber } from '../src/services/transcribe';

const STDERR = `Input #0, ogg, from 'faixa.ogg':
  Duration: 00:00:14.01, start: 0.000000, bitrate: 33 kb/s
size=       0kB time=00:00:00.00 bitrate=N/A speed=N/A    \r
[silencedetect @ 0x1] silence_start: 0
[silencedetect @ 0x1] silence_end: 5.0001 | silence_duration: 5.0001
[silencedetect @ 0x1] silence_start: 8.99992
[silencedetect @ 0x1] silence_end: 11.0001 | silence_duration: 2.00017
size=N/A time=00:00:13.99 bitrate=N/A speed= 449x    \r`;

describe('transcrição em trechos', () => {
  it('lê os silêncios e a duração da saída do ffmpeg', () => {
    const r = parseSilences(STDERR);
    expect(r.duration).toBeCloseTo(13.99, 2);
    expect(r.silences).toEqual([
      { start: 0, end: 5.0001 },
      { start: 8.99992, end: 11.0001 },
    ]);
    expect(speechFrom(r.silences, r.duration!)).toEqual([
      { start: 5.0001, end: 8.99992 },
      { start: 11.0001, end: 13.99 },
    ]);
  });

  it('silêncio até o fim do arquivo também conta', () => {
    const r = parseSilences('silence_start: 2\nsilence_end: 4 | x\nsilence_start: 30\nsize=N/A time=00:01:00.00 bitrate=N/A');
    expect(r.silences).toEqual([
      { start: 2, end: 4 },
      { start: 30, end: 60 },
    ]);
    expect(speechFrom(r.silences, 60)).toEqual([
      { start: 0, end: 2 },
      { start: 4, end: 30 },
    ]);
  });

  it('pula o silêncio, junta falas próximas e não passa do tamanho máximo por pedido', () => {
    // 40 min de faixa com uma fala de 3 s a cada minuto: ~2 min de áudio em vez de 40
    const speech = Array.from({ length: 40 }, (_, i) => ({ start: i * 60 + 10, end: i * 60 + 13 }));
    const chunks = planChunks(speech, 2400);
    const total = chunks.reduce((a, c) => a + c.duration, 0);
    expect(total).toBeCloseTo(40 * (3 + 2 * SPEECH.padS), 5);
    expect(chunks.every((c) => c.duration <= SPEECH.chunkMaxS + 1e-9)).toBe(true);
    // falas a menos de 1,5 s viram uma só
    expect(planChunks([{ start: 10, end: 12 }, { start: 13, end: 15 }], 100)[0].pieces).toEqual([{ start: 9.6, end: 15.4 }]);
    // monólogo de 5 min: pedaços de até 2 min
    const long = planChunks([{ start: 0, end: 300 }], 300);
    expect(long.map((c) => Math.round(c.duration))).toEqual([120, 120, 60]);
    // só silêncio: nada para mandar
    expect(planChunks([], 600)).toEqual([]);
  });

  it('devolve cada fala ao instante certo do arquivo original', () => {
    const chunk = { pieces: [{ start: 100, end: 110 }, { start: 300, end: 305 }], duration: 15 };
    expect(mapTime(chunk, 0)).toBe(100);
    expect(mapTime(chunk, 4.5)).toBe(104.5);
    expect(mapTime(chunk, 12)).toBe(302);
    expect(mapTime(chunk, 99)).toBe(305);
  });

  it('troca o "fetch failed" pela causa em palavras', () => {
    const fetchFailed = Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } });
    expect(describeWhisperError(fetchFailed)).toMatch(/não terminou a tempo/);
    expect(describeWhisperError({ code: 'ECONNREFUSED' })).toMatch(/container "whisper"/);
    expect(describeWhisperError({ code: 'ECONNRESET' })).toMatch(/fechou a conexão/);
  });

  it('tira as frases que o Whisper inventa no silêncio', () => {
    const segs = parseWhisper({ segments: [{ start: 0, end: 1, text: ' Legendas pela comunidade Amara.org ' }, { start: 1, end: 2, text: 'Vamos fechar a campanha.' }] });
    expect(segs.map((s) => s.text)).toEqual(['Vamos fechar a campanha.']);
  });
});

describe('áudio das reuniões em pedaços (Range)', () => {
  it('entende os pedidos do player', () => {
    expect(byteRange(undefined, 1000)).toBeNull();
    expect(byteRange('bytes=0-', 1000)).toEqual({ start: 0, end: 999 });
    expect(byteRange('bytes=100-199', 1000)).toEqual({ start: 100, end: 199 });
    expect(byteRange('bytes=-200', 1000)).toEqual({ start: 800, end: 999 });
    expect(byteRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 });
    expect(byteRange('bytes=1000-', 1000)).toBe('invalid');
    expect(byteRange('bytes=50-10', 1000)).toBe('invalid');
  });
});

let hasFfmpeg = true;
try {
  execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
} catch {
  hasFfmpeg = false;
}

describe.skipIf(!hasFfmpeg)('transcrição com o ffmpeg e um Whisper de mentira', () => {
  const originalUrl = config.whisperUrl;
  let server: http.Server | null = null;
  afterEach(() => {
    (config as { whisperUrl: string }).whisperUrl = originalUrl;
    server?.close();
    server = null;
  });

  it('manda só as falas, volta a tentar se o Whisper cai e põe as falas no tempo certo', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notas-'));
    const file = path.join(dir, 'faixa.ogg');
    // 5 s de silêncio, 4 s de "fala", 4 s de silêncio, 3 s de "fala"
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-filter_complex',
      'anullsrc=r=48000:cl=mono,atrim=duration=5[z1];sine=frequency=300:duration=4,aresample=48000,volume=0.3[s1];anullsrc=r=48000:cl=mono,atrim=duration=4[z2];sine=frequency=500:duration=3,aresample=48000,volume=0.2[s2];[z1][s1][z2][s2]concat=n=4:v=0:a=1[out]',
      '-map', '[out]', '-c:a', 'libopus', '-b:a', '32k', file,
    ]);
    const received: number[] = [];
    let posts = 0;
    server = http.createServer((req, res) => {
      if (req.method === 'GET') return res.end('<html>whisper</html>');
      const parts: Buffer[] = [];
      req.on('data', (c: Buffer) => parts.push(c));
      req.on('end', () => {
        posts++;
        // a primeira vez o Whisper "cai" no meio do pedido
        if (posts === 1) return req.socket.destroy();
        const body = Buffer.concat(parts);
        const riff = body.indexOf('RIFF');
        const dataAt = body.indexOf('data', riff + 12);
        received.push(body.readUInt32LE(dataAt + 4) / (16000 * 2));
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ segments: [{ start: 0.5, end: 1.5, text: 'primeira fala' }, { start: 5.4, end: 6, text: 'segunda fala' }] }));
      });
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
    (config as { whisperUrl: string }).whisperUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const notes: string[] = [];
    const segs = await transcriber.transcribeFile(file, notes);
    expect(notes).toEqual([]);
    expect(posts).toBe(2);
    // só as duas falas com a margem (~8,2 s), e não os 16 s do arquivo
    expect(received).toHaveLength(1);
    expect(received[0]).toBeGreaterThan(7.5);
    expect(received[0]).toBeLessThan(9);
    expect(segs[0].text).toBe('primeira fala');
    expect(segs[0].start).toBeGreaterThan(4.6);
    expect(segs[0].start).toBeLessThan(5.6);
    // 5,4 s no áudio enviado = 0,6 s depois do começo da segunda fala (13 s - margem) no arquivo original
    expect(segs[1].start).toBeGreaterThan(12.7);
    expect(segs[1].start).toBeLessThan(13.7);
    // os WAVs temporários foram apagados
    expect(fs.readdirSync(dir)).toEqual(['faixa.ogg']);
  });

  it('faixa só com silêncio não chama o Whisper', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notas-'));
    const file = path.join(dir, 'calado.ogg');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '20', '-c:a', 'libopus', file]);
    (config as { whisperUrl: string }).whisperUrl = 'http://127.0.0.1:9';
    expect(await transcriber.transcribeFile(file)).toEqual([]);
  });
});
