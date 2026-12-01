// SPDX-License-Identifier: AGPL-3.0-only
// Toca o som da tela compartilhada que vem do app desktop (PCM 16 bits estéreo, pelo MessagePort que o
// processo principal abriu) para ele virar uma faixa de áudio na call. Fila de ~60 ms: segura pequenas
// variações de entrega; se o relógio do sistema adiantar e a fila passar de 300 ms, pula para perto do
// fim (sem atraso acumulado). Sem nada tocando no computador, sai silêncio.
class ScreenAudioPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = sampleRate * 2;
    this.l = new Float32Array(this.size);
    this.r = new Float32Array(this.size);
    this.w = 0;
    this.rd = 0;
    this.count = 0;
    this.target = Math.round(sampleRate * 0.06);
    this.max = Math.round(sampleRate * 0.3);
    this.priming = true;
    this.alive = true;
    this.src = null;
    this.port.onmessage = (e) => {
      if (e.data === 'stop') {
        this.alive = false;
        if (this.src) this.src.close();
        return;
      }
      if (e.data && e.data.port) {
        this.src = e.data.port;
        this.src.onmessage = (m) => this.push(m.data);
      }
    };
  }

  push(data) {
    const bytes = data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : null;
    if (!bytes) return;
    const n = bytes.byteLength >> 2;
    const view = new DataView(bytes.buffer, bytes.byteOffset, n * 4);
    for (let i = 0; i < n; i++) {
      this.l[this.w] = view.getInt16(i * 4, true) / 32768;
      this.r[this.w] = view.getInt16(i * 4 + 2, true) / 32768;
      this.w = (this.w + 1) % this.size;
    }
    this.count += n;
    if (this.count > this.size) {
      this.count = this.size;
      this.rd = this.w;
    }
    if (this.count > this.max) {
      this.rd = (this.rd + (this.count - this.target)) % this.size;
      this.count = this.target;
    }
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const left = out[0];
    const right = out[1];
    if (!left) return this.alive;
    if (this.priming) {
      if (this.count < this.target) return this.alive;
      this.priming = false;
    }
    const n = Math.min(left.length, this.count);
    for (let i = 0; i < n; i++) {
      left[i] = this.l[this.rd];
      if (right) right[i] = this.r[this.rd];
      this.rd = (this.rd + 1) % this.size;
    }
    this.count -= n;
    // a fila esvaziou (nada tocando): espera encher de novo antes de voltar a tocar
    if (n < left.length) this.priming = true;
    return this.alive;
  }
}

registerProcessor('oi-screen-audio', ScreenAudioPlayer);
