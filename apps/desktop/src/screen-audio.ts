// SPDX-License-Identifier: AGPL-3.0-only
// Som do compartilhamento de tela. Roda o "imp-audio" (native/), que captura:
//  - janela escolhida: só o som do programa daquela janela;
//  - tela inteira: todo o som do computador, menos o do próprio Office Impera (a call não volta).
// O som (PCM 16 bits estéreo) vai para a página por um MessagePort; lá ele vira a faixa de áudio da tela.
import { MessageChannelMain, app, type MessagePortMain, type WebFrameMain } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** missing: sem o programa (build antigo/Linux); unsupported: sistema antigo; self: janela do próprio app. */
export type ScreenAudioResult = { ok: true } | { ok: false; reason: 'missing' | 'unsupported' | 'self' | 'failed' };

const EXE = process.platform === 'win32' ? 'imp-audio.exe' : 'imp-audio';

function helperPath(): string | null {
  const p = app.isPackaged ? path.join(process.resourcesPath, 'native', EXE) : path.join(__dirname, '..', 'native', 'bin', `${process.platform}-${process.arch}`, EXE);
  return fs.existsSync(p) ? p : null;
}

let current: { child: ChildProcess; port: MessagePortMain } | null = null;

/** Para a captura do som da tela (se houver). */
export function stopScreenAudio() {
  const c = current;
  current = null;
  if (!c) return;
  try {
    c.port.close();
  } catch {}
  // entrada fechada = o programa encerra sozinho, limpando a captura; se não sair, é encerrado
  try {
    c.child.stdin?.end();
  } catch {}
  const kill = setTimeout(() => {
    try {
      c.child.kill();
    } catch {}
  }, 1000);
  c.child.once('exit', () => clearTimeout(kill));
}

/** Começa a capturar o som da tela/janela escolhida e entrega à página que pediu o compartilhamento. */
export function startScreenAudio(sourceId: string, frame: WebFrameMain | null | undefined): Promise<ScreenAudioResult> {
  stopScreenAudio();
  const exe = helperPath();
  if (!exe || !frame) return Promise.resolve({ ok: false, reason: 'missing' });
  const win = /^window:(\d+):/.exec(sourceId);
  if (!win && !sourceId.startsWith('screen:')) return Promise.resolve({ ok: false, reason: 'failed' });
  const args = ['--self-pid', String(process.pid), ...(win ? ['--include-window', win[1]] : [])];

  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(exe, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    } catch {
      return resolve({ ok: false, reason: 'failed' });
    }
    let settled = false;
    let port: MessagePortMain | null = null;
    let head = Buffer.alloc(0);
    let rest = Buffer.alloc(0);
    const finish = (r: ScreenAudioResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(r);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      finish({ ok: false, reason: 'failed' });
    }, 4000);
    child.on('error', () => finish({ ok: false, reason: 'failed' }));
    child.on('exit', (code) => {
      finish({ ok: false, reason: code === 3 ? 'unsupported' : code === 4 ? 'self' : 'failed' });
      if (current?.child === child) stopScreenAudio();
    });
    child.stdin?.on('error', () => {});
    child.stdout!.on('data', (chunk: Buffer) => {
      if (!port) {
        head = Buffer.concat([head, chunk]);
        if (head.length < 8) return;
        if (head.toString('latin1', 0, 4) !== 'IMPA') {
          child.kill();
          return finish({ ok: false, reason: 'failed' });
        }
        const rate = head.readUInt32LE(4);
        const { port1, port2 } = new MessageChannelMain();
        try {
          frame.postMessage('screen-audio', { rate, channels: 2 }, [port2]);
        } catch {
          child.kill();
          return finish({ ok: false, reason: 'failed' });
        }
        port = port1;
        current = { child, port: port1 };
        // a página fechou o canal (parou de compartilhar, recarregou ou fechou): encerra a captura
        port1.on('close', () => {
          if (current?.port === port1) stopScreenAudio();
        });
        port1.start();
        finish({ ok: true });
        chunk = head.subarray(8);
      }
      // só quadros inteiros (2 canais × 16 bits); cópia própria para não mandar o buffer inteiro do Node
      const data = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      const whole = data.length - (data.length % 4);
      rest = Buffer.from(data.subarray(whole));
      if (!whole || current?.child !== child) return;
      const out = new Uint8Array(whole);
      out.set(data.subarray(0, whole));
      port?.postMessage(out);
    });
  });
}
