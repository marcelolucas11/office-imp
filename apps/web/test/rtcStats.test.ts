// SPDX-License-Identifier: AGPL-3.0-only
// Resumo das estatísticas do WebRTC usado na telemetria de conexão (Painel do ADM → Conexão e quedas).
import { describe, expect, it } from 'vitest';
import { summarizeStats, type InboundPrev } from '../src/office/rtcStats';

const report = (stats: Record<string, unknown>[]) => new Map(stats.map((s) => [s.id as string, s])) as unknown as RTCStatsReport;

const pub = (protocol: 'udp' | 'tcp', candidateType = 'host', limit = 'none') =>
  report([
    { id: 'T1', type: 'transport', selectedCandidatePairId: 'P1' },
    { id: 'P1', type: 'candidate-pair', state: 'succeeded', nominated: true, currentRoundTripTime: 0.084, availableOutgoingBitrate: 1_500_000, localCandidateId: 'L1' },
    { id: 'L1', type: 'local-candidate', protocol, candidateType },
    { id: 'R1', type: 'remote-inbound-rtp', kind: 'audio', fractionLost: 0.031 },
    { id: 'O1', type: 'outbound-rtp', kind: 'video', qualityLimitationReason: limit },
  ]);

const sub = (lost: number, received: number, concealed: number, samples: number, jitter = 0.02, silent = 0) =>
  report([{ id: 'IN1', type: 'inbound-rtp', kind: 'audio', packetsLost: lost, packetsReceived: received, concealedSamples: concealed, silentConcealedSamples: silent, totalSamplesReceived: samples, jitter }]);

describe('estatísticas da call', () => {
  it('ping, banda, UDP/TCP, perda ao enviar e o que limitou o vídeo', () => {
    const s = summarizeStats([pub('udp')], [], new Map());
    expect(s).toMatchObject({ rttMs: 84, outKbps: 1500, transport: 'udp', outLossPct: 3.1, limit: 'none', inLossPct: null });
    expect(summarizeStats([pub('tcp', 'host', 'cpu')], [], new Map())).toMatchObject({ transport: 'tcp', limit: 'cpu' });
    expect(summarizeStats([pub('udp', 'relay')], [], new Map()).transport).toBe('relay');
  });

  it('perda e áudio picotado contam só o que aconteceu desde a medição anterior', () => {
    const prev = new Map<string, InboundPrev>();
    // primeira leitura: só guarda os contadores
    expect(summarizeStats([], [sub(10, 990, 0, 48_000)], prev)).toMatchObject({ inLossPct: null, concealPct: null, jitterMs: null });
    // 30 s depois: 50 perdidos de 1000, 4800 de 48000 amostras remendadas
    const s = summarizeStats([], [sub(60, 1940, 4800, 96_000, 0.04)], prev);
    expect(s).toMatchObject({ inLossPct: 5, concealPct: 10, jitterMs: 40 });
    // sem o caminho de envio, usa o de recebimento para UDP/TCP (aqui não informado)
    expect(s.transport).toBeNull();
  });

  it('outra pessoa calada ou de microfone fechado não conta como picote', () => {
    const prev = new Map<string, InboundPrev>();
    summarizeStats([], [sub(0, 1000, 0, 48_000)], prev);
    // 30 s sem nenhum pacote: o navegador remenda tudo, mas é silêncio (antes dava "100% picotado")
    expect(summarizeStats([], [sub(0, 1000, 1_440_000, 1_488_000, 0.02, 1_400_000)], prev)).toMatchObject({ concealPct: null, inLossPct: null, jitterMs: null });
    // falando de novo: só o remendo que não é silêncio conta
    const s = summarizeStats([], [sub(0, 2500, 1_442_400, 2_928_000, 0.02, 1_400_000 + 1_200)], prev);
    expect(s.concealPct).toBe(0.1);
  });

  it('ignora a banda absurda que alguns navegadores informam antes de medir', () => {
    const r = report([
      { id: 'T1', type: 'transport', selectedCandidatePairId: 'P1' },
      { id: 'P1', type: 'candidate-pair', state: 'succeeded', nominated: true, currentRoundTripTime: 0.2, availableOutgoingBitrate: 1_000_000_000, localCandidateId: 'L1' },
      { id: 'L1', type: 'local-candidate', protocol: 'udp', candidateType: 'host' },
    ]);
    expect(summarizeStats([r], [], new Map()).outKbps).toBeNull();
  });

  it('esquece faixas que sumiram', () => {
    const prev = new Map<string, InboundPrev>([['velha', { lost: 1, received: 1, concealed: 0, silent: 0, samples: 1 }]]);
    summarizeStats([], [sub(0, 10, 0, 10)], prev);
    expect([...prev.keys()]).toEqual(['IN1']);
  });
});
