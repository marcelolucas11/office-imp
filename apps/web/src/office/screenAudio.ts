// SPDX-License-Identifier: AGPL-3.0-only
// Som da tela compartilhada que vem do app desktop (Mac e Windows): o app captura o som da janela
// escolhida (só daquele programa) ou do computador todo (tela inteira, menos o do próprio escritório)
// e manda o áudio cru por um MessagePort. Aqui ele vira uma faixa de áudio comum para publicar na call.
import workletUrl from './screenAudio.worklet.js?url';

export interface NativeAudioOffer {
  port: MessagePort;
  rate: number;
}

/**
 * Navegador: ao compartilhar com som, pede também o som da janela escolhida (opção windowAudio, Chrome
 * 141+; navegadores que não conhecem a opção simplesmente a ignoram). A aba e a tela inteira já oferecem o
 * som delas.
 */
export function addDisplayMediaHints() {
  const md = navigator.mediaDevices as (MediaDevices & { __oiHints?: boolean }) | undefined;
  if (!md?.getDisplayMedia || md.__oiHints) return;
  const original = md.getDisplayMedia.bind(md);
  md.getDisplayMedia = (opts?: DisplayMediaStreamOptions) => original(opts?.audio ? ({ windowAudio: 'window', ...opts } as DisplayMediaStreamOptions) : opts);
  md.__oiHints = true;
}

/** Chamado a cada compartilhamento de tela com som vindo do app desktop. */
export function onNativeScreenAudio(cb: (offer: NativeAudioOffer) => void) {
  const handler = (e: MessageEvent) => {
    if (e.source !== window || !e.data || e.data.type !== 'officeImp:screenAudio') return;
    const port = e.ports[0];
    if (!port) return;
    cb({ port, rate: Number(e.data.rate) || 48000 });
  };
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
}

export class NativeScreenAudio {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  track: MediaStreamTrack | null = null;

  constructor(private offer: NativeAudioOffer) {}

  async start(): Promise<MediaStreamTrack> {
    const ctx = new AudioContext({ sampleRate: this.offer.rate, latencyHint: 'interactive' });
    this.ctx = ctx;
    await ctx.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(ctx, 'oi-screen-audio', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    this.node = node;
    const dest = ctx.createMediaStreamDestination();
    dest.channelCount = 2;
    node.connect(dest);
    // o canal vai direto para o processador de áudio (fora da página), sem passar pelo JavaScript dela
    node.port.postMessage({ port: this.offer.port }, [this.offer.port]);
    await ctx.resume().catch(() => {});
    const track = dest.stream.getAudioTracks()[0];
    if (!track) throw new Error('sem faixa de áudio');
    this.track = track;
    return track;
  }

  stop() {
    try {
      this.node?.port.postMessage('stop');
    } catch {}
    try {
      this.offer.port.close();
    } catch {}
    this.node?.disconnect();
    this.node = null;
    this.track?.stop();
    this.track = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
