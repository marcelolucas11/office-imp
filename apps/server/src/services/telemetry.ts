// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PerformanceObserver, monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import {
  CLIENT_LABEL,
  DEP_LABEL,
  NET_GROUP_LABEL,
  NET_KIND,
  RTC_POOR,
  type HealthSample,
  type NetGroup,
  type NetKind,
  type NetSeverity,
} from '@office-imp/shared';
import { config } from '../config';
import { db, schema } from '../db';
import { newId } from '../lib/crypto';
import { redisPing } from '../lib/queue';
import { getSetting, setSetting } from '../lib/settings';
import { hub } from '../realtime/hub';

const warn = (e: unknown) => console.error('[telemetria] falha ao gravar', (e as Error)?.message ?? e);

/** Quanto tempo a telemetria fica guardada. */
export const NET_RETENTION_DAYS = 30;
/** O CSV leva todos os eventos do período (antes cortava nos 1000 mais recentes). */
export const CSV_MAX_EVENTS = 20000;

export interface NetEventInput {
  officeId?: string | null;
  subjectId?: string | null;
  subjectName?: string | null;
  at?: number;
  kind: NetKind;
  severity?: NetSeverity;
  source?: 'server' | 'client';
  client?: string | null;
  durationMs?: number | null;
  reason?: string | null;
  detail?: Record<string, unknown> | null;
}

/** Grava um evento de conexão. Nunca lança: a telemetria não pode derrubar nada. */
export function logNet(e: NetEventInput): Promise<void> {
  const info = NET_KIND[e.kind];
  const row = {
    id: newId(),
    officeId: e.officeId ?? null,
    subjectId: e.subjectId ?? null,
    subjectName: e.subjectName ?? null,
    at: Math.round(e.at ?? Date.now()),
    kind: e.kind,
    severity: e.severity ?? info?.severity ?? 'info',
    source: e.source ?? 'server',
    client: e.client ?? null,
    durationMs: e.durationMs === null || e.durationMs === undefined || !Number.isFinite(e.durationMs) ? null : Math.max(0, Math.min(2_000_000_000, Math.round(e.durationMs))),
    reason: e.reason ? String(e.reason).slice(0, 300) : null,
    detail: e.detail ?? null,
  };
  try {
    return db().insert(schema.netEvents).values(row).then(() => undefined, warn);
  } catch (err) {
    warn(err);
    return Promise.resolve();
  }
}

// ------------------------------------------------------------------------------------------------
// Computador dormindo não é queda
// ------------------------------------------------------------------------------------------------

/**
 * Avisos que uma suspensão explica. Quando o Windows (Modern Standby) ou o Mac dormem sem avisar o
 * app, a internet some junto e o registro mostrava "Conexão caiu sem aviso", "Não voltou a tempo" e
 * "O app perdeu a conexão" — como se fosse uma queda de rede. Ao acordar, o app conta que dormiu.
 */
export const SLEEP_EXPLAINS: NetKind[] = ['ws_drop', 'ws_lost', 'ws_weak', 'rtc_reconnecting', 'rtc_disconnected', 'net_offline', 'net_online'];
/** A rede costuma cair um pouco antes do instante que o app consegue informar. */
const SLEEP_LEAD_MS = 60_000;

const SLEEP_REASON: Record<string, string> = {
  lid: 'Tampa do notebook fechada',
  sleep_idle: 'O computador dormiu por inatividade',
  sleep: 'O computador entrou em suspensão',
  sleep_detected: 'O computador dormiu (o app ficou parado e voltou sozinho)',
  shutdown: 'O computador foi desligado',
};

/**
 * A pessoa voltou contando que o computador dormiu em `at`: troca os avisos de queda desse intervalo
 * por um registro só, "O computador dormiu", com quanto tempo durou.
 */
export async function explainSleep(o: { officeId: string; subjectId: string; subjectName: string; client: string | null; at: number; reason: string }): Promise<void> {
  const now = Date.now();
  if (!Number.isFinite(o.at) || o.at > now || o.at < now - 86400_000) return;
  const d = db();
  const rows = await d
    .select({ id: schema.netEvents.id, kind: schema.netEvents.kind })
    .from(schema.netEvents)
    .where(and(eq(schema.netEvents.subjectId, o.subjectId), gte(schema.netEvents.at, o.at - SLEEP_LEAD_MS), lte(schema.netEvents.at, now), inArray(schema.netEvents.kind, SLEEP_EXPLAINS)));
  const replaced: Record<string, number> = {};
  for (const r of rows) replaced[r.kind] = (replaced[r.kind] ?? 0) + 1;
  await logNet({
    officeId: o.officeId,
    subjectId: o.subjectId,
    subjectName: o.subjectName,
    client: o.client,
    at: o.at,
    kind: 'sleep',
    durationMs: now - o.at,
    reason: SLEEP_REASON[o.reason] ?? 'O computador dormiu',
    detail: { reason: o.reason, ...(rows.length ? { replaced } : {}) },
  });
  if (rows.length) await d.delete(schema.netEvents).where(inArray(schema.netEvents.id, rows.map((r) => r.id))).catch(warn);
}

/** Intervalos em que a pessoa estava com o computador dormindo (últimas 24 h). */
export async function sleepWindows(subjectId: string, now = Date.now()): Promise<{ from: number; to: number }[]> {
  const rows = await db()
    .select({ at: schema.netEvents.at, durationMs: schema.netEvents.durationMs })
    .from(schema.netEvents)
    .where(and(eq(schema.netEvents.subjectId, subjectId), eq(schema.netEvents.kind, 'sleep'), gte(schema.netEvents.at, now - 2 * 86400_000)));
  return rows.map((r) => ({ from: r.at - SLEEP_LEAD_MS, to: r.at + (r.durationMs ?? 0) }));
}

// ------------------------------------------------------------------------------------------------
// Saúde do servidor
// ------------------------------------------------------------------------------------------------

interface CpuTimes {
  total: number;
  idle: number;
  iowait: number;
  steal: number;
}

/** /proc/stat (dentro do Docker mostra a VPS inteira). */
function readCpu(): CpuTimes | null {
  try {
    const line = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0];
    const v = line.trim().split(/\s+/).slice(1).map(Number);
    // user nice system idle iowait irq softirq steal guest guest_nice
    const [user, nice, system, idle, iowait = 0, irq = 0, softirq = 0, steal = 0] = v;
    const total = user + nice + system + idle + iowait + irq + softirq + steal;
    return { total, idle: idle + iowait, iowait, steal };
  } catch {
    return null;
  }
}

/** /proc/meminfo: memória da VPS (o MemAvailable já desconta cache que pode ser liberado). */
function readMem(): { memPct: number; swapMb: number } | null {
  try {
    const m = new Map<string, number>();
    for (const l of fs.readFileSync('/proc/meminfo', 'utf8').split('\n')) {
      const [k, v] = l.split(':');
      if (v) m.set(k.trim(), Number.parseInt(v, 10));
    }
    const total = m.get('MemTotal') ?? 0;
    const avail = m.get('MemAvailable') ?? 0;
    if (!total) return null;
    const swap = Math.max(0, (m.get('SwapTotal') ?? 0) - (m.get('SwapFree') ?? 0));
    return { memPct: round1(((total - avail) / total) * 100), swapMb: Math.round(swap / 1024) };
  } catch {
    const total = os.totalmem();
    return { memPct: round1(((total - os.freemem()) / total) * 100), swapMb: 0 };
  }
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Linux PSI do container (cgroup v2): % do tempo em que alguma tarefa esperou o recurso (média de 10 s). */
function readPsi(res: 'cpu' | 'memory' | 'io'): number | null {
  try {
    const line = fs.readFileSync(`/sys/fs/cgroup/${res}.pressure`, 'utf8').split('\n')[0];
    const m = /avg10=([\d.]+)/.exec(line);
    return m ? round1(Number(m[1])) : null;
  } catch {
    return null;
  }
}

async function timed(fn: () => Promise<unknown>, timeoutMs = 3000): Promise<number | null> {
  const t0 = performance.now();
  try {
    await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs))]);
    return Math.round(performance.now() - t0);
  } catch {
    return null;
  }
}

async function pingLivekit(): Promise<number | null> {
  return timed(async () => {
    const r = await fetch(config.livekit.apiUrl, { signal: AbortSignal.timeout(3000) });
    // o LiveKit responde "OK" na raiz
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  });
}

type DepName = 'livekit' | 'postgres' | 'redis';

/** Limites que abrem um incidente de sobrecarga. */
export const OVERLOAD = { cpuPct: 90, stealPct: 20, lagMs: 200 };
const SAMPLE_MS = 30_000;

class HealthMonitor {
  private timer: NodeJS.Timeout | null = null;
  private lastCpu: CpuTimes | null = readCpu();
  private loop = monitorEventLoopDelay({ resolution: 20 });
  latest: HealthSample | null = null;
  private recent: HealthSample[] = [];
  private depFails = new Map<DepName, number>();
  private depDownAt = new Map<DepName, number>();
  private overloadAt: number | null = null;
  private overloadPeak: Record<string, number> = {};
  private hotStreak = 0;
  private coolStreak = 0;
  private memLowAt: number | null = null;
  private busy = false;
  /** O incidente aberto é de CPU/CPU roubada (overload) ou só do app engasgando (app_lag). */
  private overloadKind: 'overload' | 'app_lag' = 'overload';
  private lastProc = { cpu: process.cpuUsage(), at: performance.now() };
  private gc = { total: 0, max: 0 };
  private gcObserver: PerformanceObserver | null = null;

  start() {
    if (this.timer) return;
    this.loop.enable();
    try {
      this.gcObserver = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          this.gc.total += e.duration;
          this.gc.max = Math.max(this.gc.max, e.duration);
        }
      });
      this.gcObserver.observe({ entryTypes: ['gc'] });
    } catch {}
    this.timer = setInterval(() => void this.tick(), SAMPLE_MS);
    this.timer.unref();
    setTimeout(() => void this.tick(), 5000).unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.loop.disable();
    this.gcObserver?.disconnect();
    this.gcObserver = null;
  }

  /** Amostra agora (também usado nos testes). */
  async tick(): Promise<HealthSample | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      const s = await this.sample();
      this.latest = s;
      this.recent.push(s);
      if (this.recent.length > 20) this.recent.shift();
      await db().insert(schema.healthSamples).values({ at: s.at, data: s as unknown as Record<string, number | null> }).onConflictDoNothing().catch(warn);
      await this.incidents(s);
      return s;
    } catch (e) {
      warn(e);
      return null;
    } finally {
      this.busy = false;
    }
  }

  private async sample(): Promise<HealthSample> {
    const cpu = readCpu();
    let cpuPct: number | null = null;
    let stealPct: number | null = null;
    let iowaitPct: number | null = null;
    if (cpu && this.lastCpu) {
      const dt = cpu.total - this.lastCpu.total;
      if (dt > 0) {
        cpuPct = round1(Math.max(0, 100 * (1 - (cpu.idle - this.lastCpu.idle) / dt)));
        stealPct = round1(Math.max(0, (100 * (cpu.steal - this.lastCpu.steal)) / dt));
        iowaitPct = round1(Math.max(0, (100 * (cpu.iowait - this.lastCpu.iowait)) / dt));
      }
    }
    this.lastCpu = cpu;
    const mem = readMem();
    const lagMs = this.loop.count ? round1(this.loop.percentile(99) / 1e6) : null;
    const maxLagMs = this.loop.count ? round1(this.loop.max / 1e6) : null;
    this.loop.reset();
    // CPU do próprio processo no intervalo: separa "o app estava ocupado" de "o app estava esperando"
    const procCpu = process.cpuUsage(this.lastProc.cpu);
    const nowPerf = performance.now();
    const wallMs = nowPerf - this.lastProc.at;
    const appCpuPct = wallMs > 0 ? round1(((procCpu.user + procCpu.system) / 1000 / wallMs) * 100) : null;
    this.lastProc = { cpu: process.cpuUsage(), at: nowPerf };
    const gcMs = Math.round(this.gc.total);
    const gcMaxMs = round1(this.gc.max);
    this.gc = { total: 0, max: 0 };
    const [livekitMs, dbMs, redisMs] = await Promise.all([pingLivekit(), timed(() => db().execute(sql`select 1`)), redisPing()]);
    let online = 0;
    let inCall = 0;
    for (const r of hub.all()) {
      online += r.players.size;
      inCall += r.tracker?.inCallCount() ?? 0;
    }
    return {
      at: Date.now(),
      cpuPct,
      stealPct,
      iowaitPct,
      load1: round1(os.loadavg()[0]),
      cpus: os.cpus().length || null,
      memPct: mem?.memPct ?? null,
      swapMb: mem?.swapMb ?? null,
      lagMs,
      maxLagMs,
      rssMb: Math.round(process.memoryUsage().rss / 1048576),
      heapMb: Math.round(process.memoryUsage().heapUsed / 1048576),
      appCpuPct,
      gcMs,
      gcMaxMs,
      psiCpu: readPsi('cpu'),
      psiMem: readPsi('memory'),
      psiIo: readPsi('io'),
      livekitMs,
      dbMs,
      redisMs: redisMs === undefined ? null : redisMs,
      online,
      inCall,
    };
  }

  private async incidents(s: HealthSample) {
    // serviços internos: 2 falhas seguidas (1 min) abrem o incidente
    const deps: [DepName, number | null | undefined][] = [
      ['livekit', s.livekitMs],
      ['postgres', s.dbMs],
    ];
    if (config.redisUrl) deps.push(['redis', s.redisMs]);
    for (const [dep, ms] of deps) {
      if (ms === null) {
        const n = (this.depFails.get(dep) ?? 0) + 1;
        this.depFails.set(dep, n);
        if (n === 2) {
          const since = s.at - SAMPLE_MS;
          this.depDownAt.set(dep, since);
          await logNet({ at: since, kind: 'dep_down', reason: `${DEP_LABEL[dep]} não responde`, detail: { dep } });
        }
      } else {
        this.depFails.set(dep, 0);
        const since = this.depDownAt.get(dep);
        if (since) {
          this.depDownAt.delete(dep);
          await logNet({ kind: 'dep_up', reason: `${DEP_LABEL[dep]} voltou a responder`, durationMs: s.at - since, detail: { dep, ms } });
        }
      }
    }

    // sobrecarga: CPU, CPU roubada ou app travando por 2 amostras seguidas
    const hot = (s.cpuPct ?? 0) >= OVERLOAD.cpuPct || (s.stealPct ?? 0) >= OVERLOAD.stealPct || (s.lagMs ?? 0) >= OVERLOAD.lagMs;
    this.hotStreak = hot ? this.hotStreak + 1 : 0;
    this.coolStreak = hot ? 0 : this.coolStreak + 1;
    if (this.overloadAt === null && this.hotStreak >= 2) {
      this.overloadAt = s.at - SAMPLE_MS;
      this.overloadPeak = {};
      // CPU e CPU roubada normais: não é a VPS, é o processo do app que engasgou
      const vpsHot = (s.cpuPct ?? 0) >= OVERLOAD.cpuPct || (s.stealPct ?? 0) >= OVERLOAD.stealPct;
      this.overloadKind = vpsHot ? 'overload' : 'app_lag';
      await logNet({ at: this.overloadAt, kind: this.overloadKind, reason: overloadReason(s), detail: pick(s) });
    }
    if (this.overloadAt !== null) {
      for (const k of ['cpuPct', 'stealPct', 'lagMs', 'load1'] as const) this.overloadPeak[k] = Math.max(this.overloadPeak[k] ?? 0, s[k] ?? 0);
      if (this.coolStreak >= 2) {
        const p = this.overloadPeak;
        await logNet({
          kind: this.overloadKind === 'app_lag' ? 'app_lag_end' : 'overload_end',
          durationMs: s.at - this.overloadAt,
          reason: `Pico: CPU ${p.cpuPct ?? 0}%, CPU roubada ${p.stealPct ?? 0}%, atraso do app ${p.lagMs ?? 0} ms`,
          detail: { peak: p },
        });
        this.overloadAt = null;
      }
    }

    // memória
    const memLow = (s.memPct ?? 0) >= 92 || ((s.swapMb ?? 0) >= 512 && (s.memPct ?? 0) >= 85);
    if (memLow && this.memLowAt === null) {
      this.memLowAt = s.at;
      await logNet({ kind: 'mem_low', reason: `Memória em uso ${s.memPct}%${s.swapMb ? `, ${s.swapMb} MB em swap` : ''}`, detail: pick(s) });
    } else if (!memLow && this.memLowAt !== null && (s.memPct ?? 100) < 85) {
      await logNet({ kind: 'mem_ok', durationMs: s.at - this.memLowAt, reason: `Memória em uso ${s.memPct}%` });
      this.memLowAt = null;
    }
  }

  /** Para o painel: últimas amostras e incidentes abertos agora. */
  snapshot() {
    return {
      latest: this.latest,
      recent: this.recent,
      open: {
        overloadSince: this.overloadAt,
        overloadKind: this.overloadAt === null ? null : this.overloadKind,
        memLowSince: this.memLowAt,
        down: [...this.depDownAt.entries()].map(([dep, since]) => ({ dep, since, label: DEP_LABEL[dep] })),
      },
    };
  }
}

export function overloadReason(s: HealthSample): string {
  const parts: string[] = [];
  if ((s.cpuPct ?? 0) >= OVERLOAD.cpuPct) parts.push(`CPU em ${s.cpuPct}%`);
  if ((s.stealPct ?? 0) >= OVERLOAD.stealPct) parts.push(`${s.stealPct}% da CPU roubada pelo provedor (Contabo)`);
  if ((s.lagMs ?? 0) >= OVERLOAD.lagMs) {
    const cause = lagCause(s);
    parts.push(`app travando ${s.lagMs} ms${cause ? ` (${cause})` : ''}`);
  }
  return parts.join(', ') || 'sobrecarga';
}

/** O provável motivo de o app engasgar, pelas medições do próprio processo. */
export function lagCause(s: HealthSample): string | null {
  if ((s.gcMaxMs ?? 0) >= 100 || (s.gcMs ?? 0) >= 2000) return `coleta de memória do Node: ${s.gcMs} ms parado, pico de ${s.gcMaxMs} ms, ${s.heapMb ?? '?'} MB em uso`;
  if ((s.appCpuPct ?? 0) >= 70) return `o próprio app ocupado: ${s.appCpuPct}% de um núcleo`;
  if ((s.psiIo ?? 0) >= 10) return `esperando o disco: ${s.psiIo}% do tempo`;
  if ((s.psiMem ?? 0) >= 10) return `esperando memória do container: ${s.psiMem}% do tempo`;
  if ((s.psiCpu ?? 0) >= 10) return `esperando CPU: ${s.psiCpu}% do tempo`;
  if (s.appCpuPct !== undefined && s.appCpuPct !== null) return `o app usou só ${s.appCpuPct}% de um núcleo: estava parado esperando algo fora dele`;
  return null;
}

function pick(s: HealthSample) {
  return {
    cpuPct: s.cpuPct,
    stealPct: s.stealPct,
    iowaitPct: s.iowaitPct,
    load1: s.load1,
    memPct: s.memPct,
    swapMb: s.swapMb,
    lagMs: s.lagMs,
    maxLagMs: s.maxLagMs ?? null,
    appCpuPct: s.appCpuPct ?? null,
    gcMs: s.gcMs ?? null,
    gcMaxMs: s.gcMaxMs ?? null,
    heapMb: s.heapMb ?? null,
    rssMb: s.rssMb,
    psiCpu: s.psiCpu ?? null,
    psiMem: s.psiMem ?? null,
    psiIo: s.psiIo ?? null,
    online: s.online,
    inCall: s.inCall,
  };
}

export const health = new HealthMonitor();

// ------------------------------------------------------------------------------------------------
// Início, reinício e queda do servidor
// ------------------------------------------------------------------------------------------------

const crashFile = () => path.join(config.dataDir, 'last-crash.json');

/** Erro fatal: grava o motivo num arquivo (síncrono, o processo vai morrer) para registrar ao voltar. */
export function installCrashRecorder() {
  const record = (kind: string, err: unknown) => {
    try {
      const e = err as Error;
      fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(crashFile(), JSON.stringify({ at: Date.now(), kind, message: String(e?.message ?? err).slice(0, 500), stack: String(e?.stack ?? '').slice(0, 2000), version: config.version }));
    } catch {}
  };
  process.on('uncaughtException', (err) => {
    console.error('[office-imp] erro fatal:', err);
    record('uncaughtException', err);
    process.exit(1);
  });
  process.on('unhandledRejection', (err) => {
    console.error('[office-imp] promessa rejeitada sem tratamento:', err);
    record('unhandledRejection', err);
    process.exit(1);
  });
}

/** Desligamento limpo (SIGTERM do Docker ao atualizar/reiniciar). */
export async function markCleanShutdown(): Promise<void> {
  await setSetting('shutdown', { at: Date.now(), version: config.version }).catch(warn);
}

export interface BootInfo {
  heartbeat: number | null;
  shutdown: { at: number; version?: string } | null;
  update: { at: number; to: string; from?: string } | null;
  lastVersion: string | null;
  crash: { at: number; kind: string; message: string } | null;
}

/** Lê, antes de qualquer coisa mudar, como o servidor tinha parado. */
export async function readBootInfo(): Promise<BootInfo> {
  const hb = (await getSetting<{ at: number }>('heartbeat').catch(() => null))?.at ?? null;
  const shutdown = await getSetting<{ at: number; version?: string }>('shutdown').catch(() => null);
  const update = await getSetting<{ at: number; to: string; from?: string }>('pendingUpdate').catch(() => null);
  const lastVersion = (await getSetting<{ v: string }>('lastVersion').catch(() => null))?.v ?? null;
  let crash: BootInfo['crash'] = null;
  try {
    crash = JSON.parse(await fsp.readFile(crashFile(), 'utf8'));
  } catch {}
  return { heartbeat: hb, shutdown: shutdown?.at ? shutdown : null, update: update?.at ? update : null, lastVersion, crash };
}

/** Registra como o servidor voltou: início normal, reinício (atualização) ou queda (e quanto tempo ficou fora). */
export async function recordBoot(b: BootInfo, now = Date.now()): Promise<void> {
  const v = config.version;
  const changed = b.lastVersion && b.lastVersion !== v ? ` (versão ${b.lastVersion} → ${v})` : '';
  if (!b.heartbeat) {
    await logNet({ kind: 'server_start', reason: `Primeira execução da versão ${v}` });
  } else if (b.crash && b.crash.at >= b.heartbeat - 60_000) {
    await logNet({ kind: 'server_crash', durationMs: now - b.crash.at, reason: `Erro no app: ${b.crash.message}`, detail: { error: b.crash.kind, version: v } });
  } else if (b.shutdown && b.shutdown.at >= b.heartbeat - 60_000) {
    const upd = b.update && b.update.at <= b.shutdown.at + 5000 && b.update.at >= b.shutdown.at - 30 * 60_000;
    const reason = upd || changed ? `Atualização do servidor${changed}` : 'Reiniciado (comando de reinício, Docker ou atualização manual)';
    await logNet({ kind: 'server_restart', durationMs: now - b.shutdown.at, reason, detail: { from: b.lastVersion, to: v } });
  } else {
    const down = now - b.heartbeat;
    // a VPS inteira ficou fora se ela ligou depois da última batida do app
    const vpsRebooted = os.uptime() * 1000 < down + 120_000;
    const reason = vpsRebooted
      ? 'A VPS inteira reiniciou (queda ou reinício pelo provedor, ou reinício manual da máquina)'
      : 'O app parou sem aviso: provável falta de memória (o Docker encerra o processo) ou reinício do Docker';
    await logNet({ kind: 'server_crash', durationMs: down, reason: reason + changed, detail: { vpsRebooted, hostUptimeS: Math.round(os.uptime()), version: v } });
  }
  await fsp.rm(crashFile(), { force: true }).catch(() => {});
  await setSetting('shutdown', { at: 0 }).catch(warn);
  await setSetting('pendingUpdate', { at: 0 }).catch(warn);
  await setSetting('lastVersion', { v }).catch(warn);
}

export async function markUpdateRequested(to: string): Promise<void> {
  await setSetting('pendingUpdate', { at: Date.now(), to, from: config.version }).catch(warn);
  await logNet({ kind: 'server_update', reason: `Atualização de ${config.version} para ${to} pedida. As conexões caem por alguns segundos.`, detail: { from: config.version, to } });
}

// ------------------------------------------------------------------------------------------------
// Limpeza
// ------------------------------------------------------------------------------------------------

export async function purgeTelemetry(now = Date.now()): Promise<void> {
  const cut = now - NET_RETENTION_DAYS * 86400_000;
  await db().delete(schema.netEvents).where(lt(schema.netEvents.at, cut));
  await db().delete(schema.healthSamples).where(lt(schema.healthSamples.at, cut));
  await db().delete(schema.rtcSamples).where(lt(schema.rtcSamples.at, cut));
}

// ------------------------------------------------------------------------------------------------
// Relatório para o painel
// ------------------------------------------------------------------------------------------------

export interface NetFilter {
  group?: NetGroup | '';
  severity?: NetSeverity | '';
  subjectId?: string;
  dropsOnly?: boolean;
}

export interface NetEventRow {
  id: string;
  at: number;
  kind: NetKind;
  label: string;
  icon: string;
  group: NetGroup;
  severity: NetSeverity;
  source: 'server' | 'client';
  subjectId: string | null;
  subjectName: string | null;
  client: string | null;
  durationMs: number | null;
  reason: string | null;
  detail: Record<string, unknown> | null;
  /** Evento do servidor inteiro (afeta todos os escritórios). */
  global: boolean;
}

export interface NetPersonRow {
  subjectId: string;
  name: string;
  client: string | null;
  /** Quedas sentidas (conexão do escritório, áudio/vídeo, internet). */
  drops: number;
  officeDrops: number;
  avDrops: number;
  offline: number;
  /** Das quedas do escritório, quantas voltaram sozinhas sem sair da call. */
  resumed: number;
  lost: number;
  otherSession: number;
  /** Tempo total fora do ar (ms). */
  downMs: number;
  poorMs: number;
  lastAt: number | null;
  samples: number;
  avgRttMs: number | null;
  avgJitterMs: number | null;
  avgInLossPct: number | null;
  avgOutLossPct: number | null;
  avgConcealPct: number | null;
  /** % das amostras com qualidade ruim. */
  poorPct: number | null;
  transport: 'udp' | 'tcp' | 'relay' | null;
  /** % das amostras em que o vídeo enviado foi limitado pela CPU do computador. */
  cpuLimitedPct: number | null;
}

export interface Diagnosis {
  level: 'ok' | 'info' | 'warn' | 'error';
  title: string;
  text: string;
  /** Onde provavelmente está o problema. */
  where: 'server' | 'person' | 'network' | 'app' | 'none';
}

const DAY = 86400_000;

function parseRange(fromQ?: string, toQ?: string, now = Date.now()): { from: number; to: number } {
  const n = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : v ? Date.parse(v) : NaN);
  let to = n(toQ);
  let from = n(fromQ);
  if (!Number.isFinite(to)) to = now;
  if (!Number.isFinite(from)) from = to - DAY;
  if (from >= to) from = to - DAY;
  // no máximo o período guardado
  from = Math.max(from, to - NET_RETENTION_DAYS * DAY - DAY);
  return { from, to };
}

function toRow(r: typeof schema.netEvents.$inferSelect): NetEventRow {
  const info = NET_KIND[r.kind as NetKind] ?? { label: r.kind, icon: '•', severity: 'info', group: 'server' };
  return {
    id: r.id,
    at: r.at,
    kind: r.kind as NetKind,
    label: info.label,
    icon: info.icon,
    group: info.group,
    severity: r.severity,
    source: r.source,
    subjectId: r.subjectId,
    subjectName: r.subjectName,
    client: r.client,
    durationMs: r.durationMs,
    reason: r.reason ? r.reason.replace(/\[object (Progress)?Event\]/g, 'erro de rede (sem conexão com o servidor)') : r.reason,
    detail: r.detail,
    global: r.officeId === null,
  };
}

/** Quantas amostras de saúde mostrar no gráfico (as demais são agrupadas). */
const HEALTH_POINTS = 288;

function downsample(rows: HealthSample[], from: number, to: number): HealthSample[] {
  if (rows.length <= HEALTH_POINTS) return rows;
  const step = (to - from) / HEALTH_POINTS;
  const out: HealthSample[] = [];
  let bucket: HealthSample[] = [];
  let edge = from + step;
  const flush = () => {
    if (!bucket.length) return;
    const avg = (k: keyof HealthSample, fn: 'avg' | 'max' = 'avg') => {
      const v = bucket.map((b) => b[k]).filter((x): x is number => typeof x === 'number');
      if (!v.length) return null;
      return round1(fn === 'max' ? Math.max(...v) : v.reduce((a, b) => a + b, 0) / v.length);
    };
    // serviço fora do ar em alguma amostra do grupo: o ponto mostra a queda
    const anyNull = (k: keyof HealthSample) => bucket.some((b) => b[k] === null);
    out.push({
      at: bucket[bucket.length - 1].at,
      cpuPct: avg('cpuPct'),
      stealPct: avg('stealPct', 'max'),
      iowaitPct: avg('iowaitPct'),
      load1: avg('load1'),
      cpus: avg('cpus'),
      memPct: avg('memPct', 'max'),
      swapMb: avg('swapMb', 'max'),
      lagMs: avg('lagMs', 'max'),
      rssMb: avg('rssMb', 'max'),
      livekitMs: anyNull('livekitMs') ? null : avg('livekitMs'),
      dbMs: anyNull('dbMs') ? null : avg('dbMs'),
      redisMs: avg('redisMs'),
      online: avg('online', 'max') ?? 0,
      inCall: avg('inCall', 'max') ?? 0,
    });
    bucket = [];
  };
  for (const r of rows) {
    while (r.at > edge) {
      flush();
      edge += step;
    }
    bucket.push(r);
  }
  flush();
  return out;
}

function pctile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

/**
 * "Removido da sala" (código 4 do LiveKit) é o servidor trocando a pessoa de sala ao andar entre as
 * áreas do escritório: é o funcionamento normal, não queda. Até a 1.15.0 isso entrava nas quedas.
 */
function isAreaSwitch(e: { kind: string; detail: Record<string, unknown> | null }): boolean {
  return e.kind === 'rtc_disconnected' && e.detail?.code === 4;
}

function isDrop(e: { kind: string; detail: Record<string, unknown> | null }): boolean {
  return Boolean(NET_KIND[e.kind as keyof typeof NET_KIND]?.drop) && !isAreaSwitch(e);
}

/**
 * Amostras gravadas antes da 1.15.1: com a outra pessoa calada ou de microfone fechado não chega
 * pacote nenhum, o navegador remenda o silêncio e a conta dava "100% do áudio picotado". Não é
 * picote: fica fora da média e do "Call ruim".
 */
function silentConceal(s: { conceal: number | null; inLoss: number | null }): boolean {
  return s.inLoss === null && (s.conceal ?? 0) >= 995;
}

const avgOf = (v: (number | null)[]) => {
  const x = v.filter((n): n is number => typeof n === 'number');
  return x.length ? round1(x.reduce((a, b) => a + b, 0) / x.length) : null;
};

/** Quantos eventos o painel mostra (o CSV leva todos, até o limite da consulta). */
const PANEL_EVENTS = 1000;
const MAX_EVENTS = 20000;

export async function netReport(officeId: string, fromQ?: string, toQ?: string, filter: NetFilter = {}, tz = 'America/Sao_Paulo', maxEvents = PANEL_EVENTS) {
  const { from, to } = parseRange(fromQ, toQ);
  const d = db();
  const inRange = and(gte(schema.netEvents.at, from), lte(schema.netEvents.at, to));
  const ofOffice = or(eq(schema.netEvents.officeId, officeId), isNull(schema.netEvents.officeId));
  const all = (await d.select().from(schema.netEvents).where(and(inRange, ofOffice)).orderBy(desc(schema.netEvents.at)).limit(MAX_EVENTS)).map(toRow);

  const samples = await d
    .select()
    .from(schema.rtcSamples)
    .where(and(eq(schema.rtcSamples.officeId, officeId), gte(schema.rtcSamples.at, from), lte(schema.rtcSamples.at, to)))
    .orderBy(asc(schema.rtcSamples.at))
    .limit(50000);

  const healthRows = (await d.select().from(schema.healthSamples).where(and(gte(schema.healthSamples.at, from), lte(schema.healthSamples.at, to))).orderBy(asc(schema.healthSamples.at))).map(
    (r) => ({ ...(r.data as unknown as HealthSample), at: r.at }),
  );

  // nomes de quem só aparece nas amostras
  const names = new Map<string, string>();
  for (const e of all) if (e.subjectId && e.subjectName) names.set(e.subjectId, e.subjectName);
  const missing = [...new Set(samples.map((s) => s.subjectId))].filter((id) => !names.has(id));
  if (missing.length) {
    const users = await d.select({ id: schema.users.id, name: schema.users.displayName }).from(schema.users).where(inArray(schema.users.id, missing));
    for (const u of users) names.set(u.id, u.name);
    const guests = await d.select({ id: schema.guests.id, name: schema.guests.displayName }).from(schema.guests).where(inArray(schema.guests.id, missing));
    for (const g of guests) names.set(g.id, g.name);
  }

  // ---- por pessoa ----
  const people = new Map<string, NetPersonRow>();
  const person = (id: string, name?: string | null, client?: string | null): NetPersonRow => {
    let p = people.get(id);
    if (!p) {
      p = {
        subjectId: id,
        name: name ?? names.get(id) ?? id,
        client: client ?? null,
        drops: 0,
        officeDrops: 0,
        avDrops: 0,
        offline: 0,
        resumed: 0,
        lost: 0,
        otherSession: 0,
        downMs: 0,
        poorMs: 0,
        lastAt: null,
        samples: 0,
        avgRttMs: null,
        avgJitterMs: null,
        avgInLossPct: null,
        avgOutLossPct: null,
        avgConcealPct: null,
        poorPct: null,
        transport: null,
        cpuLimitedPct: null,
      };
      people.set(id, p);
    }
    if (client && !p.client) p.client = client;
    return p;
  };
  for (const e of all) {
    if (!e.subjectId) continue;
    const p = person(e.subjectId, e.subjectName, e.client);
    const info = NET_KIND[e.kind];
    if (info && isDrop(e)) {
      p.drops++;
      p.lastAt = Math.max(p.lastAt ?? 0, e.at);
      if (e.group === 'office') p.officeDrops++;
      else if (e.group === 'av') p.avDrops++;
      else if (e.group === 'network') p.offline++;
    }
    if (e.kind === 'ws_resumed') p.resumed++;
    if (e.kind === 'ws_lost') p.lost++;
    if (e.kind === 'other_session') p.otherSession++;
    if (e.kind === 'ws_resumed' || e.kind === 'ws_lost' || e.kind === 'ws_rejoin' || e.kind === 'rtc_reconnected' || e.kind === 'net_online') p.downMs += e.durationMs ?? 0;
    if (e.kind === 'rtc_poor_end') p.poorMs += e.durationMs ?? 0;
  }
  const bySubject = new Map<string, typeof samples>();
  for (const s of samples) {
    const list = bySubject.get(s.subjectId) ?? [];
    list.push(s);
    bySubject.set(s.subjectId, list);
  }
  for (const [id, list] of bySubject) {
    const p = person(id, null, list[list.length - 1]?.client ?? null);
    p.samples = list.length;
    p.avgRttMs = avgOf(list.map((s) => s.rttMs));
    p.avgJitterMs = avgOf(list.map((s) => s.jitterMs));
    p.avgInLossPct = avgOf(list.map((s) => (s.inLoss === null ? null : s.inLoss / 10)));
    p.avgOutLossPct = avgOf(list.map((s) => (s.outLoss === null ? null : s.outLoss / 10)));
    p.avgConcealPct = avgOf(list.map((s) => (s.conceal === null || silentConceal(s) ? null : s.conceal / 10)));
    const poor = list.filter(
      (s) =>
        s.quality === 'poor' ||
        s.quality === 'lost' ||
        (s.inLoss ?? 0) / 10 >= RTC_POOR.lossPct ||
        (!silentConceal(s) && (s.conceal ?? 0) / 10 >= RTC_POOR.concealPct) ||
        (s.rttMs ?? 0) >= RTC_POOR.rttMs ||
        (s.jitterMs ?? 0) >= RTC_POOR.jitterMs,
    ).length;
    p.poorPct = round1((100 * poor) / list.length);
    const tc = { udp: 0, tcp: 0, relay: 0 };
    for (const s of list) if (s.transport === 'udp' || s.transport === 'tcp' || s.transport === 'relay') tc[s.transport]++;
    const total = tc.udp + tc.tcp + tc.relay;
    p.transport = total ? (tc.relay / total > 0.3 ? 'relay' : tc.tcp / total > 0.3 ? 'tcp' : 'udp') : null;
    const withVideo = list.filter((s) => s.limit !== null);
    p.cpuLimitedPct = withVideo.length ? round1((100 * withVideo.filter((s) => s.limit === 'cpu').length) / withVideo.length) : null;
  }
  const peopleRows = [...people.values()].sort((a, b) => b.drops - a.drops || (b.poorPct ?? 0) - (a.poorPct ?? 0) || a.name.localeCompare(b.name, 'pt-BR'));

  // ---- quedas ao longo do tempo (por hora até 3 dias; por dia acima disso) ----
  const bucketMs = to - from <= 3 * DAY ? 3600_000 : DAY;
  const start = Math.floor(from / bucketMs) * bucketMs;
  const buckets: { t: number; office: number; av: number; network: number; server: number }[] = [];
  for (let t = start; t <= to; t += bucketMs) buckets.push({ t, office: 0, av: 0, network: 0, server: 0 });
  for (const e of all) {
    if (!isDrop(e)) continue;
    const i = Math.floor((e.at - start) / bucketMs);
    if (buckets[i]) buckets[i][e.group]++;
  }

  // ---- resumo ----
  const drops = all.filter((e) => isDrop(e) && e.subjectId);
  const wsDrops = all.filter((e) => e.kind === 'ws_drop').length;
  const resumed = all.filter((e) => e.kind === 'ws_resumed');
  const lost = all.filter((e) => e.kind === 'ws_lost').length;
  const serverDown = all.filter((e) => e.kind === 'server_crash' || e.kind === 'server_restart');
  const downs = all.filter((e) => (e.kind === 'ws_resumed' || e.kind === 'ws_lost' || e.kind === 'ws_rejoin' || e.kind === 'rtc_reconnected') && e.durationMs !== null).map((e) => e.durationMs!);
  const cpu = healthRows.map((h) => h.cpuPct).filter((x): x is number => x !== null);
  const steal = healthRows.map((h) => h.stealPct).filter((x): x is number => x !== null);
  const lag = healthRows.map((h) => h.lagMs).filter((x): x is number => x !== null);
  const mem = healthRows.map((h) => h.memPct).filter((x): x is number => x !== null);
  const summary = {
    drops: drops.length,
    peopleAffected: new Set(drops.map((e) => e.subjectId)).size,
    wsDrops,
    resumed: resumed.length,
    lost,
    autoRecoverPct: wsDrops ? round1((100 * resumed.length) / wsDrops) : null,
    avgDownMs: downs.length ? Math.round(downs.reduce((a, b) => a + b, 0) / downs.length) : null,
    avDrops: all.filter((e) => (e.kind === 'rtc_reconnecting' || e.kind === 'rtc_disconnected' || e.kind === 'rtc_connect_fail') && !isAreaSwitch(e)).length,
    serverIncidents: serverDown.length + all.filter((e) => e.kind === 'dep_down' || e.kind === 'overload' || e.kind === 'app_lag' || e.kind === 'mem_low').length,
    serverDowntimeMs: serverDown.reduce((n, e) => n + (e.durationMs ?? 0), 0),
    cpuP95: pctile(cpu, 95),
    stealP95: pctile(steal, 95),
    stealMax: steal.length ? Math.max(...steal) : null,
    lagP95: pctile(lag, 95),
    memMax: mem.length ? Math.max(...mem) : null,
    avgLossPct: avgOf(samples.map((s) => (s.inLoss === null ? null : s.inLoss / 10))),
    avgRttMs: avgOf(samples.map((s) => s.rttMs)),
  };

  // ---- log (com filtros) ----
  let events = all;
  if (filter.group) events = events.filter((e) => e.group === filter.group);
  if (filter.severity) events = events.filter((e) => (filter.severity === 'warn' ? e.severity !== 'info' : e.severity === filter.severity));
  if (filter.subjectId) events = events.filter((e) => e.subjectId === filter.subjectId);
  if (filter.dropsOnly) events = events.filter((e) => isDrop(e));
  const totalEvents = events.length;
  events = events.slice(0, maxEvents);

  return {
    from,
    to,
    bucketMs,
    summary,
    buckets,
    health: downsample(healthRows, from, to),
    people: peopleRows,
    events,
    totalEvents,
    diagnosis: diagnose(all, peopleRows, healthRows, summary, tz),
    now: { ...health.snapshot(), version: config.version, uptimeS: Math.round(process.uptime()), hostUptimeS: Math.round(os.uptime()) },
  };
}

export type NetReport = Awaited<ReturnType<typeof netReport>>;

const fmtWhen = (at: number, tz = 'America/Sao_Paulo') => new Date(at).toLocaleString('pt-BR', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' });
export const fmtDur = (ms: number | null | undefined): string => {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60 ? `${s % 60} s` : ''}`.trim();
  return `${Math.floor(m / 60)} h ${m % 60} min`;
};

/** Regras simples que apontam onde está o problema (servidor, internet de alguém, app). */
export function diagnose(all: NetEventRow[], people: NetPersonRow[], healthRows: HealthSample[], summary: { drops: number; wsDrops: number; resumed: number }, tz = 'America/Sao_Paulo'): Diagnosis[] {
  const out: Diagnosis[] = [];
  const when = (at: number) => fmtWhen(at, tz);

  const crashes = all.filter((e) => e.kind === 'server_crash');
  const restarts = all.filter((e) => e.kind === 'server_restart');
  if (crashes.length) {
    const last = crashes[0];
    out.push({
      level: 'error',
      where: 'server',
      title: `O servidor caiu ${crashes.length} vez(es)`,
      text: `Todo mundo cai junto quando isso acontece. Última: ${when(last.at)}, fora do ar por ${fmtDur(last.durationMs)} — ${last.reason ?? ''}. Se o motivo for falta de memória, aumente o plano da VPS ou baixe o WHISPER_MODEL para "base".`,
    });
  }
  if (restarts.length) {
    out.push({
      level: 'info',
      where: 'server',
      title: `O servidor reiniciou ${restarts.length} vez(es) (atualização ou reinício)`,
      text: `Em cada reinício as conexões caem por alguns segundos. Último: ${when(restarts[0].at)}. Prefira atualizar fora do horário de trabalho.`,
    });
  }
  for (const e of all.filter((x) => x.kind === 'dep_down').slice(0, 3)) {
    out.push({ level: 'error', where: 'server', title: e.reason ?? 'Serviço interno parou', text: `Às ${when(e.at)}. Se for o LiveKit, todas as calls caem; confira "docker compose logs livekit" na VPS.` });
  }

  // quedas coletivas: 3+ pessoas caindo no mesmo minuto, sem reinício do servidor
  const wsDrops = all.filter((e) => (e.kind === 'ws_drop' || e.kind === 'rtc_reconnecting' || e.kind === 'rtc_disconnected') && !isAreaSwitch(e)).sort((a, b) => a.at - b.at);
  const serverTimes = [...crashes, ...restarts].map((e) => e.at);
  const clusters: { at: number; people: Set<string> }[] = [];
  for (const e of wsDrops) {
    if (!e.subjectId) continue;
    if (serverTimes.some((t) => Math.abs(t - e.at) < 5 * 60_000)) continue;
    const c = clusters.find((x) => e.at - x.at <= 60_000);
    if (c) c.people.add(e.subjectId);
    else clusters.push({ at: e.at, people: new Set([e.subjectId]) });
  }
  const collective = clusters.filter((c) => c.people.size >= 3);
  if (collective.length) {
    const times = collective.slice(-3).map((c) => `${when(c.at)} (${c.people.size} pessoas)`).join(', ');
    out.push({
      level: 'error',
      where: 'server',
      title: `${collective.length} queda(s) coletiva(s): várias pessoas caíram no mesmo minuto`,
      text: `Quando muita gente cai junto o problema está na VPS ou na rede dela, não na internet de cada um. Quando: ${times}. Compare com o gráfico de saúde do servidor nesses horários.`,
    });
  }

  // saúde da VPS
  const steal = healthRows.map((h) => h.stealPct).filter((x): x is number => x !== null);
  const cpu = healthRows.map((h) => h.cpuPct).filter((x): x is number => x !== null);
  const lag = healthRows.map((h) => h.lagMs).filter((x): x is number => x !== null);
  const mem = healthRows.map((h) => h.memPct).filter((x): x is number => x !== null);
  const stealAvg = steal.length ? steal.reduce((a, b) => a + b, 0) / steal.length : 0;
  const stealMax = steal.length ? Math.max(...steal) : 0;
  if (stealMax >= 15 || stealAvg >= 5) {
    out.push({
      level: stealMax >= 25 ? 'error' : 'warn',
      where: 'server',
      title: `CPU roubada pela Contabo: média ${round1(stealAvg)}%, pico ${round1(stealMax)}%`,
      text: 'A máquina física da VPS está dividida com outros clientes e às vezes não entrega a CPU contratada. Para o áudio isso vira picote e atraso. Se acontecer sempre, migre para um plano com CPU dedicada ou para outro data center.',
    });
  }
  const cpu95 = pctile(cpu, 95) ?? 0;
  if (cpu95 >= 85) {
    out.push({
      level: 'warn',
      where: 'server',
      title: `CPU da VPS no limite (95% do tempo abaixo de ${round1(cpu95)}%)`,
      text: 'O LiveKit precisa de folga de CPU para repassar o áudio sem atraso. A transcrição (Whisper) e o CRM disputam a mesma CPU: a versão nova dá prioridade ao LiveKit, mas se continuar alto aumente o plano.',
    });
  }
  const lag95 = pctile(lag, 95) ?? 0;
  if (lag95 >= 150) {
    out.push({ level: 'warn', where: 'app', title: `O app do servidor está travando (atraso de ${round1(lag95)} ms)`, text: 'Movimento, chat e reconexões ficam lentos. Normalmente acompanha CPU alta ou CPU roubada.' });
  }
  // o app engasgou com a VPS folgada: em que horários (algo agendado na máquina aparece no :00 e :30)
  const lags = all.filter((e) => e.kind === 'app_lag' || (e.kind === 'overload' && /app travando/.test(e.reason ?? '') && !/CPU em|roubada/.test(e.reason ?? '')));
  if (lags.length >= 3) {
    const minuteOf = (at: number) => Number(new Intl.DateTimeFormat('pt-BR', { timeZone: tz, minute: 'numeric' }).format(new Date(at)));
    const onTheHour = lags.filter((e) => {
      const m = minuteOf(e.at);
      return m <= 1 || m >= 59 || (m >= 29 && m <= 31);
    }).length;
    const clock = onTheHour / lags.length >= 0.4;
    out.push({
      level: 'info',
      where: 'app',
      title: `O app do servidor engasgou ${lags.length} vez(es) com a VPS folgada`,
      text: `Pausas de 0,2 a 0,5 s no processo do escritório, com CPU e memória da VPS sobrando (não é falta de plano). A voz não passa por esse processo; o que sente é o movimento dos bonecos.${
        clock ? ` ${onTheHour} de ${lags.length} foram perto da hora cheia ou da meia hora: procure algo agendado na VPS nesses minutos (backup ou tarefa do CRM no Easypanel, cron).` : ''
      } O motivo provável de cada um aparece no registro.`,
    });
  }
  const memMax = mem.length ? Math.max(...mem) : 0;
  if (memMax >= 92) {
    out.push({ level: 'warn', where: 'server', title: `Memória da VPS chegou a ${round1(memMax)}%`, text: 'Com a memória cheia o Docker pode matar o app ou o LiveKit (todo mundo cai). Reduza o modelo do Whisper ou aumente a memória da VPS.' });
  }

  // por pessoa
  const withDrops = people.filter((p) => p.drops > 0);
  const total = withDrops.reduce((n, p) => n + p.drops, 0);
  const sorted = [...withDrops].sort((a, b) => b.drops - a.drops);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)].drops : 0;
  for (const p of sorted.slice(0, 4)) {
    if (p.drops < 3) break;
    if (sorted.length > 1 && p.drops < Math.max(3, median * 3) && p.drops / total < 0.5) continue;
    out.push({
      level: 'warn',
      where: 'person',
      title: `${p.name}: ${p.drops} quedas — a internet dessa pessoa é a mais instável`,
      text: `As outras pessoas quase não caem, então o problema é local (Wi-Fi fraco, roteador, operadora). Peça para usar cabo ou ficar perto do roteador.${p.offline ? ` O computador ficou sem internet ${p.offline} vez(es).` : ''}`,
    });
  }
  for (const p of people) {
    if (p.samples >= 4 && (p.transport === 'tcp' || p.transport === 'relay')) {
      out.push({
        level: 'warn',
        where: 'network',
        title: `${p.name}: a rede bloqueia UDP (áudio e vídeo indo por ${p.transport === 'relay' ? 'relay' : 'TCP'})`,
        text: 'Por TCP qualquer perda de pacote trava o áudio por um instante. Libere a porta UDP 7882 no firewall ou roteador dessa pessoa (redes corporativas e algumas operadoras bloqueiam).',
      });
    }
    if (p.samples >= 4 && (p.avgConcealPct ?? 0) >= 3) {
      out.push({
        level: 'warn',
        where: 'person',
        title: `${p.name}: o áudio chega picotado (${p.avgConcealPct}% remendado)`,
        text: `Perda média de ${p.avgInLossPct ?? 0}% e oscilação de ${p.avgJitterMs ?? 0} ms. Se só essa pessoa tem isso, é a internet dela; se todo mundo tem, é o servidor.`,
      });
    }
    if (p.samples >= 4 && (p.cpuLimitedPct ?? 0) >= 50) {
      out.push({ level: 'info', where: 'person', title: `${p.name}: o computador está no limite`, text: 'O vídeo enviado está sendo reduzido por falta de CPU. Fechar abas e programas pesados ou desligar o "vídeo em alta" ajuda.' });
    }
    if (p.otherSession) {
      out.push({
        level: 'info',
        where: 'app',
        title: `${p.name} abriu o escritório em dois lugares ${p.otherSession} vez(es)`,
        text: 'Cada vez que abre no navegador e no app (ou em duas abas), a sessão anterior cai. Para a pessoa parece uma queda. Oriente a usar só o app.',
      });
    }
  }

  if (summary.wsDrops && summary.resumed) {
    out.push({
      level: 'info',
      where: 'none',
      title: `${summary.resumed} de ${summary.wsDrops} quedas de conexão voltaram sozinhas sem sair da call`,
      text: 'É a reconexão automática: a pessoa continua no escritório e na call por até 30 s enquanto a internet volta.',
    });
  }
  if (!out.length) {
    out.push({ level: 'ok', where: 'none', title: 'Nenhum problema encontrado no período', text: summary.drops ? 'Houve quedas isoladas, sem padrão.' : 'Nenhuma queda registrada.' });
  }
  const order = { error: 0, warn: 1, info: 2, ok: 3 };
  return out.sort((a, b) => order[a.level] - order[b.level]).slice(0, 14);
}

// ------------------------------------------------------------------------------------------------
// CSV
// ------------------------------------------------------------------------------------------------

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // evita fórmulas ao abrir no Excel
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",;\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function netCsv(rows: NetEventRow[], tz = 'America/Sao_Paulo'): string {
  const head = ['data', 'hora', 'pessoa', 'app', 'evento', 'tipo', 'gravidade', 'motivo', 'duração (s)', 'origem', 'detalhes'];
  const lines = [head.join(';')];
  for (const r of rows) {
    const d = new Date(r.at);
    lines.push(
      [
        d.toLocaleDateString('pt-BR', { timeZone: tz }),
        d.toLocaleTimeString('pt-BR', { timeZone: tz }),
        r.subjectName ?? (r.global ? 'Servidor' : ''),
        r.client ? (CLIENT_LABEL[r.client] ?? r.client) : '',
        r.label,
        NET_GROUP_LABEL[r.group],
        r.severity === 'error' ? 'erro' : r.severity === 'warn' ? 'alerta' : 'info',
        r.reason ?? '',
        r.durationMs === null ? '' : (r.durationMs / 1000).toFixed(1),
        r.source === 'server' ? 'servidor' : 'app',
        r.detail ? JSON.stringify(r.detail) : '',
      ]
        .map(csvCell)
        .join(';'),
    );
  }
  return '﻿' + lines.join('\n');
}
