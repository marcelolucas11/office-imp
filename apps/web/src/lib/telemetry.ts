// SPDX-License-Identifier: AGPL-3.0-only
import type { ClientNetKind, RtcSample } from '@office-imp/shared';
import { useGame } from '../game/store';
import { api, ApiError } from './api';
import { desktop } from './session';

/**
 * Telemetria de conexão do app: o que só o computador da pessoa vê (o áudio e vídeo reconectando,
 * a internet caindo, a qualidade da call). Vai em lotes para o servidor e fica guardada neste
 * computador enquanto não dá para enviar (por exemplo, durante a própria queda).
 * Aparece para a administração em Painel do ADM → Conexão e quedas.
 */

interface QueuedEvent {
  officeId: string;
  kind: ClientNetKind;
  at: number;
  durationMs?: number | null;
  reason?: string | null;
  detail?: Record<string, unknown> | null;
}

interface QueuedSample extends RtcSample {
  officeId: string;
}

const KEY = 'oi.telemetry';
const MAX_EVENTS = 200;
const MAX_SAMPLES = 60;

function clientKind(): 'mac' | 'win' | 'linux' | 'web' {
  if (!desktop) return 'web';
  return desktop.platform === 'darwin' ? 'mac' : desktop.platform === 'win32' ? 'win' : 'linux';
}

/** Hora no relógio do servidor (os horários do painel são todos do servidor). */
export function serverNow(): number {
  return Date.now() + (useGame.getState().timeOffset || 0);
}

class Telemetry {
  private events: QueuedEvent[] = [];
  private samples: QueuedSample[] = [];
  private timer: number | null = null;
  private sending = false;
  private offlineAt: number | null = null;

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      if (saved && Array.isArray(saved.events)) this.events = saved.events.slice(-MAX_EVENTS);
      if (saved && Array.isArray(saved.samples)) this.samples = saved.samples.slice(-MAX_SAMPLES);
    } catch {}
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', () => this.onOffline());
      window.addEventListener('online', () => this.onOnline());
      window.setInterval(() => void this.flush(), 30_000);
      if (this.events.length || this.samples.length) this.soon(5000);
    }
  }

  private officeId(): string | null {
    return useGame.getState().office?.id ?? null;
  }

  /** Registra um evento do escritório atual (ignorado fora de um escritório). */
  event(kind: ClientNetKind, opts: { at?: number; durationMs?: number | null; reason?: string | null; detail?: Record<string, unknown> | null } = {}) {
    const officeId = this.officeId();
    if (!officeId) return;
    this.events.push({ officeId, kind, at: Math.round(opts.at ?? serverNow()), durationMs: opts.durationMs ?? null, reason: opts.reason ?? null, detail: opts.detail ?? null });
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
    this.save();
    this.soon(1500);
  }

  /** Uma amostra de qualidade da call (a cada 30 s, enquanto há call). */
  sample(s: RtcSample) {
    const officeId = this.officeId();
    if (!officeId) return;
    this.samples.push({ ...s, officeId });
    if (this.samples.length > MAX_SAMPLES) this.samples.splice(0, this.samples.length - MAX_SAMPLES);
    this.save();
  }

  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ events: this.events, samples: this.samples }));
    } catch {}
  }

  private soon(ms: number) {
    if (this.timer) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, ms);
  }

  async flush() {
    if (this.sending || (!this.events.length && !this.samples.length)) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    this.sending = true;
    try {
      const offices = new Set([...this.events.map((e) => e.officeId), ...this.samples.map((s) => s.officeId)]);
      for (const officeId of offices) {
        const events = this.events.filter((e) => e.officeId === officeId).slice(0, 50);
        const samples = this.samples.filter((s) => s.officeId === officeId).slice(0, 30);
        try {
          await api.post('/api/telemetry', {
            officeId,
            client: clientKind(),
            events: events.map(({ officeId: _o, ...e }) => e),
            samples: samples.map(({ officeId: _o, ...s }) => s),
          });
        } catch (e) {
          // sem acesso ou dados recusados: descarta (não adianta tentar de novo); falha de rede: tenta depois
          if (!(e instanceof ApiError) || e.status < 400 || e.status >= 500 || e.status === 429) return;
        }
        this.events = this.events.filter((e) => !events.includes(e));
        this.samples = this.samples.filter((s) => !samples.includes(s));
        this.save();
      }
    } finally {
      this.sending = false;
    }
  }

  private inOffice() {
    const g = useGame.getState();
    return g.phase === 'online' || g.phase === 'reconnecting';
  }

  private onOffline() {
    if (!this.inOffice() || this.offlineAt) return;
    this.offlineAt = serverNow();
    this.event('net_offline', { at: this.offlineAt, reason: 'O sistema avisou que o computador perdeu a internet (Wi-Fi ou cabo)', detail: { net: netType() } });
  }

  private onOnline() {
    if (!this.offlineAt) return;
    const since = this.offlineAt;
    this.offlineAt = null;
    this.event('net_online', { durationMs: serverNow() - since, reason: 'A internet do computador voltou', detail: { net: netType() } });
  }
}

/** Tipo de rede que o navegador informa ('4g', '3g', 'wifi'…), quando informa. */
export function netType(): string | null {
  const c = (navigator as any).connection;
  return (c?.type && c.type !== 'unknown' ? c.type : c?.effectiveType) ?? null;
}

export const telemetry = new Telemetry();
