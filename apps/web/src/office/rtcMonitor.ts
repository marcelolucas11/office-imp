// SPDX-License-Identifier: AGPL-3.0-only
import { RoomEvent, Track, type Room } from 'livekit-client';
import { RTC_DISCONNECT_LABEL, rtcSampleIsPoor, type RtcSample } from '@office-imp/shared';
import { net } from '../game/net';
import { netType, serverNow, telemetry } from '../lib/telemetry';
import { summarizeStats, type InboundPrev } from './rtcStats';

/** De quanto em quanto tempo medir a call. */
const SAMPLE_MS = 30_000;
/** Conectar o áudio e vídeo demorou mais que isto: registra como lento. */
export const SLOW_CONNECT_MS = 5000;

/**
 * Mede a qualidade da call no computador da pessoa (ping, perda de pacotes, oscilação, áudio
 * picotado, UDP ou TCP) e registra quando o áudio e vídeo reconecta ou cai. Leve: uma leitura de
 * estatísticas a cada 30 s, só enquanto há call.
 */
export class RtcMonitor {
  private room: Room | null = null;
  private timer: number | null = null;
  private prev = new Map<string, InboundPrev>();
  private reconnectingAt: number | null = null;
  private poorStreak = 0;
  private goodStreak = 0;
  private poorSince: number | null = null;
  private poorWhy: string[] = [];
  private tcpReported = false;
  private offs: (() => void)[] = [];

  /** Começa a acompanhar a sala principal (chamado a cada conexão nova). */
  attach(room: Room) {
    this.detach();
    this.room = room;
    this.prev.clear();
    this.tcpReported = false;
    const on = <E extends RoomEvent>(ev: E, fn: (...a: any[]) => void) => {
      room.on(ev as any, fn);
      this.offs.push(() => room.off(ev as any, fn));
    };
    const startReconnect = (what: string) => {
      if (this.reconnectingAt) return;
      this.reconnectingAt = serverNow();
      telemetry.event('rtc_reconnecting', { at: this.reconnectingAt, reason: what, detail: { net: netType() } });
    };
    on(RoomEvent.SignalReconnecting, () => startReconnect('O canal de controle do áudio e vídeo caiu; reconectando'));
    on(RoomEvent.Reconnecting, () => startReconnect('A mídia (áudio e vídeo) parou de passar; reconectando'));
    on(RoomEvent.Reconnected, () => {
      if (!this.reconnectingAt) return;
      telemetry.event('rtc_reconnected', { durationMs: serverNow() - this.reconnectingAt, reason: 'Voltou sem sair da call' });
      this.reconnectingAt = null;
    });
    this.timer = window.setInterval(() => void this.tick(), SAMPLE_MS);
  }

  detach() {
    for (const off of this.offs) off();
    this.offs = [];
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.room = null;
    this.reconnectingAt = null;
    this.endPoor();
  }

  /** A sala caiu sem a gente pedir (o LiveKit desistiu de reconectar). */
  disconnected(reason: number | undefined) {
    // 4 = removido da sala pelo servidor: é a troca de sala ao andar entre as áreas, não queda
    if (reason === 4) {
      this.reconnectingAt = null;
      return;
    }
    const label = reason !== undefined ? (RTC_DISCONNECT_LABEL[reason] ?? `motivo ${reason}`) : 'motivo desconhecido';
    telemetry.event('rtc_disconnected', {
      durationMs: this.reconnectingAt ? serverNow() - this.reconnectingAt : null,
      reason: `Caiu: ${label}`,
      detail: { code: reason ?? null, net: netType(), online: navigator.onLine },
    });
    this.reconnectingAt = null;
  }

  private endPoor() {
    if (this.poorSince === null) return;
    telemetry.event('rtc_poor_end', { durationMs: serverNow() - this.poorSince, reason: `Estava com ${this.poorWhy.join(', ')}` });
    this.poorSince = null;
    this.poorStreak = 0;
    this.goodStreak = 0;
  }

  private async tick() {
    const room = this.room;
    if (!room || room.state !== 'connected') return;
    try {
      const s = await this.collect(room);
      if (!s || this.room !== room) return;
      telemetry.sample(s);
      if ((s.transport === 'tcp' || s.transport === 'relay') && !this.tcpReported) {
        this.tcpReported = true;
        telemetry.event('rtc_tcp', {
          reason: s.transport === 'relay' ? 'A mídia passa por um relay (TURN): a rede bloqueia a conexão direta' : 'A rede bloqueia UDP: a mídia passa por TCP, que trava o áudio a cada perda',
          detail: { transport: s.transport, net: s.net },
        });
      }
      const why = rtcSampleIsPoor(s);
      if (why.length) {
        this.goodStreak = 0;
        this.poorStreak++;
        // duas medições seguidas ruins (1 min): registra
        if (this.poorStreak === 2 && this.poorSince === null) {
          this.poorSince = s.at - SAMPLE_MS;
          this.poorWhy = why;
          telemetry.event('rtc_poor', { at: this.poorSince, reason: why.join(', '), detail: { ...s } });
        }
      } else {
        this.poorStreak = 0;
        this.goodStreak++;
        if (this.goodStreak >= 2) this.endPoor();
      }
    } catch (e) {
      console.warn('[rtc] estatísticas', e);
    }
  }

  /** Lê as estatísticas do WebRTC e resume numa amostra. Sem call (nada enviado nem recebido): null. */
  async collect(room: Room): Promise<RtcSample | null> {
    const pubReports: RTCStatsReport[] = [];
    for (const pub of room.localParticipant.trackPublications.values()) {
      if (!pub.track) continue;
      const r = await pub.track.getRTCStatsReport().catch(() => undefined);
      if (r) pubReports.push(r);
    }
    const subReports: RTCStatsReport[] = [];
    for (const p of room.remoteParticipants.values()) {
      for (const pub of p.trackPublications.values()) {
        if (!pub.track || pub.kind !== Track.Kind.Audio || subReports.length >= 8) continue;
        const r = await pub.track.getRTCStatsReport().catch(() => undefined);
        if (r) subReports.push(r);
      }
    }
    if (!pubReports.length && !subReports.length) return null;

    const st = summarizeStats(pubReports, subReports, this.prev);
    return {
      at: serverNow(),
      ...st,
      quality: (room.localParticipant.connectionQuality as RtcSample['quality']) ?? null,
      wsRttMs: net.wsRtt,
      net: netType(),
    };
  }
}

export const rtcMonitor = new RtcMonitor();
