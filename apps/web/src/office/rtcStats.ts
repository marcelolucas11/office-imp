// SPDX-License-Identifier: AGPL-3.0-only
import type { RtcSample } from '@office-imp/shared';

/** Contadores do áudio recebido na medição anterior (para calcular a diferença). */
export interface InboundPrev {
  lost: number;
  received: number;
  concealed: number;
  /** Parte do remendo que é silêncio (a outra pessoa calada ou de microfone fechado). */
  silent: number;
  samples: number;
}

/** Algo com a forma de um RTCStatsReport (Map de estatísticas). */
export type StatsLike = Pick<RTCStatsReport, 'forEach' | 'get'>;

export type StatsSummary = Pick<RtcSample, 'rttMs' | 'jitterMs' | 'inLossPct' | 'outLossPct' | 'concealPct' | 'outKbps' | 'transport' | 'limit'>;

/**
 * Resume as estatísticas do WebRTC de uma janela: ping e banda (par de candidatos escolhido), UDP,
 * TCP ou relay; perda, oscilação e áudio remendado no que chega (diferença desde `prev`, que é
 * atualizado); perda no que sai (medida pelo servidor) e o que limitou o vídeo enviado.
 */
export function summarizeStats(pubReports: StatsLike[], subReports: StatsLike[], prev: Map<string, InboundPrev>): StatsSummary {
  let rttMs: number | null = null;
  let outKbps: number | null = null;
  let transport: RtcSample['transport'] = null;
  const pair = (r: StatsLike) => {
    let sel: any = null;
    r.forEach((s: any) => {
      if (s.type === 'transport' && s.selectedCandidatePairId) sel = r.get(s.selectedCandidatePairId) ?? sel;
    });
    if (!sel) {
      r.forEach((s: any) => {
        if (s.type === 'candidate-pair' && s.state === 'succeeded' && (s.nominated || s.selected)) sel = s;
      });
    }
    if (!sel) return;
    if (typeof sel.currentRoundTripTime === 'number') rttMs = Math.round(sel.currentRoundTripTime * 1000);
    // alguns navegadores informam 1 Gbps antes de terem uma estimativa: ignora valores absurdos
    if (typeof sel.availableOutgoingBitrate === 'number' && sel.availableOutgoingBitrate < 200_000_000) outKbps = Math.round(sel.availableOutgoingBitrate / 1000);
    const local: any = r.get(sel.localCandidateId);
    if (local) transport = local.candidateType === 'relay' ? 'relay' : local.protocol === 'tcp' ? 'tcp' : 'udp';
  };
  // o caminho de envio vale mais (é o que os outros ouvem); sem ele, o de recebimento
  for (const r of [...pubReports, ...subReports]) {
    if (transport) break;
    pair(r);
  }

  // recebido: perda, oscilação e áudio remendado (diferença desde a última medição)
  let lost = 0;
  let received = 0;
  let concealed = 0;
  let total = 0;
  const jitters: number[] = [];
  const seen = new Set<string>();
  for (const r of subReports) {
    r.forEach((s: any) => {
      if (s.type !== 'inbound-rtp' || s.kind !== 'audio' || seen.has(s.id)) return;
      seen.add(s.id);
      const cur = {
        lost: s.packetsLost ?? 0,
        received: s.packetsReceived ?? 0,
        concealed: s.concealedSamples ?? 0,
        silent: s.silentConcealedSamples ?? 0,
        samples: s.totalSamplesReceived ?? 0,
      };
      const before = prev.get(s.id);
      prev.set(s.id, cur);
      if (!before) return;
      const got = Math.max(0, cur.received - before.received);
      const gone = Math.max(0, cur.lost - before.lost);
      // Sem pacote nenhum na janela, a outra pessoa está de microfone fechado (o servidor para de
      // mandar) ou calada (DTX): o navegador "remenda" o silêncio e isso não é picote. Antes isso
      // virava "100% do áudio picotado" por horas seguidas em quem só ficava na call em silêncio.
      if (got === 0 && gone === 0) return;
      if (typeof s.jitter === 'number') jitters.push(s.jitter * 1000);
      lost += gone;
      received += got;
      // picote de verdade = remendo que não é silêncio
      concealed += Math.max(0, cur.concealed - before.concealed - Math.max(0, cur.silent - before.silent));
      total += Math.max(0, cur.samples - before.samples);
    });
  }
  for (const id of [...prev.keys()]) if (!seen.has(id)) prev.delete(id);

  // enviado: perda medida pelo servidor e o que limitou o vídeo
  let outLossPct: number | null = null;
  let limit: RtcSample['limit'] = null;
  for (const r of pubReports) {
    r.forEach((s: any) => {
      if (s.type === 'remote-inbound-rtp' && s.kind === 'audio' && typeof s.fractionLost === 'number') outLossPct = Math.round(s.fractionLost * 1000) / 10;
      if (s.type === 'outbound-rtp' && s.kind === 'video' && s.qualityLimitationReason) {
        const q = s.qualityLimitationReason;
        // com mais de uma camada (simulcast), vale a pior
        if (q === 'cpu' || q === 'bandwidth') limit = q;
        else if (q === 'other' && (!limit || limit === 'none')) limit = 'other';
        else if (q === 'none' && !limit) limit = 'none';
      }
    });
  }

  const r1 = (n: number) => Math.round(n * 10) / 10;
  return {
    rttMs,
    jitterMs: jitters.length ? Math.round(jitters.reduce((a, b) => a + b, 0) / jitters.length) : null,
    inLossPct: lost + received > 0 ? r1((100 * lost) / (lost + received)) : null,
    outLossPct,
    concealPct: total > 0 ? r1((100 * concealed) / total) : null,
    outKbps,
    transport,
    limit,
  };
}
