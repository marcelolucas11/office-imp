// SPDX-License-Identifier: AGPL-3.0-only
// Painel do ADM → Conexão e quedas: cada queda com data, hora, motivo e quanto tempo durou; a saúde
// da VPS (CPU, CPU roubada, memória, LiveKit, banco); a qualidade da call de cada pessoa (ping,
// perda, UDP/TCP) e um diagnóstico que aponta onde está o problema.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CLIENT_LABEL, NET_GROUP_LABEL, type HealthSample, type NetGroup, type NetKind, type NetSeverity } from '@office-imp/shared';
import { Badge, Button, Empty, Select, Spinner, Toggle, cx } from '@office-imp/ui';
import { api, errMsg } from '../lib/api';
import { t } from '../lib/i18n';
import { Emo } from '../lib/icons';
import { OfficeSelect, Page, useOfficeChoice } from './util';

interface NetEvent {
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
  global: boolean;
}

interface Person {
  subjectId: string;
  name: string;
  client: string | null;
  drops: number;
  officeDrops: number;
  avDrops: number;
  offline: number;
  resumed: number;
  lost: number;
  otherSession: number;
  downMs: number;
  poorMs: number;
  lastAt: number | null;
  samples: number;
  avgRttMs: number | null;
  avgJitterMs: number | null;
  avgInLossPct: number | null;
  avgOutLossPct: number | null;
  avgConcealPct: number | null;
  poorPct: number | null;
  transport: 'udp' | 'tcp' | 'relay' | null;
  cpuLimitedPct: number | null;
}

interface Diagnosis {
  level: 'ok' | 'info' | 'warn' | 'error';
  title: string;
  text: string;
  where: string;
}

interface Report {
  from: number;
  to: number;
  bucketMs: number;
  summary: {
    drops: number;
    peopleAffected: number;
    wsDrops: number;
    resumed: number;
    lost: number;
    autoRecoverPct: number | null;
    avgDownMs: number | null;
    avDrops: number;
    serverIncidents: number;
    serverDowntimeMs: number;
    cpuP95: number | null;
    stealP95: number | null;
    stealMax: number | null;
    lagP95: number | null;
    memMax: number | null;
    avgLossPct: number | null;
    avgRttMs: number | null;
  };
  buckets: { t: number; office: number; av: number; network: number; server: number }[];
  health: HealthSample[];
  people: Person[];
  events: NetEvent[];
  totalEvents: number;
  diagnosis: Diagnosis[];
  now: {
    latest: HealthSample | null;
    open: { overloadSince: number | null; overloadKind?: 'overload' | 'app_lag' | null; memLowSince: number | null; down: { dep: string; since: number; label: string }[] };
    version: string;
    uptimeS: number;
    hostUptimeS: number;
  };
}

/** Cores das categorias (paleta categórica validada para o fundo escuro do painel). */
const GROUP_COLOR: Record<NetGroup, string> = { office: '#338ced', av: '#e76624', network: '#00a888', server: '#d28e05' };
const GROUPS: NetGroup[] = ['office', 'av', 'network', 'server'];
/** Cores de estado (sempre com ícone e texto, nunca só a cor). */
const STATUS = { good: '#0aac23', warning: '#fbb315', serious: '#f18a59', critical: '#dc3c3d' };

type Period = '1h' | '24h' | '7d' | '30d';
const PERIOD_MS: Record<Period, number> = { '1h': 3600_000, '24h': 86400_000, '7d': 7 * 86400_000, '30d': 30 * 86400_000 };

export function dur(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

const num = (v: number | null | undefined, unit = '', digits = 0) => (v === null || v === undefined ? '—' : `${v.toFixed(digits).replace('.', ',')}${unit}`);

function useClock(tz: string) {
  return useMemo(() => {
    const d = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit', year: '2-digit' });
    const h = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const hm = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
    const dm = new Intl.DateTimeFormat('pt-BR', { timeZone: tz, day: '2-digit', month: '2-digit' });
    return { date: (ts: number) => d.format(ts), time: (ts: number) => h.format(ts), hm: (ts: number) => hm.format(ts), dm: (ts: number) => dm.format(ts) };
  }, [tz]);
}

// ---------------------------------------------------------------------------------------------
// Peças
// ---------------------------------------------------------------------------------------------

function Section({ title, right, children, testId }: { title: string; right?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="rounded-2xl border border-line bg-panel p-4" data-testid={testId}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-gold">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Tile({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: keyof typeof STATUS }) {
  return (
    <div className="rounded-xl bg-panel-2 p-3" title={hint}>
      <p className="flex items-center gap-1.5 text-lg font-semibold tabular-nums text-stone-100">
        {tone ? <span className="inline-block h-2 w-2 rounded-full" style={{ background: STATUS[tone] }} /> : null}
        {value}
      </p>
      <p className="text-[11px] text-muted">{label}</p>
    </div>
  );
}

/** Um indicador da saúde agora: ícone + texto + cor (nunca só a cor). */
function Gauge({ label, value, tone, hint }: { label: string; value: string; tone: keyof typeof STATUS; hint?: string }) {
  const icon = tone === 'good' ? '✓' : tone === 'warning' ? '!' : tone === 'serious' ? '!!' : '✕';
  const word = tone === 'good' ? t('net.ok', 'ok') : tone === 'warning' ? t('net.attention', 'atenção') : tone === 'serious' ? t('net.high', 'alto') : t('net.critical', 'crítico');
  return (
    <div className="rounded-xl border border-line bg-panel-2 p-3" title={hint}>
      <p className="text-[11px] text-muted">{label}</p>
      <p className="mt-0.5 text-base font-semibold tabular-nums text-stone-100">{value}</p>
      <p className="mt-1 inline-flex items-center gap-1.5 text-[11px]">
        <span className="grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] font-bold text-ink" style={{ background: STATUS[tone] }}>
          {icon}
        </span>
        <span className="text-stone-300">{word}</span>
      </p>
    </div>
  );
}

const toneOf = (v: number | null | undefined, warn: number, bad: number, crit: number): keyof typeof STATUS =>
  v === null || v === undefined ? 'good' : v >= crit ? 'critical' : v >= bad ? 'serious' : v >= warn ? 'warning' : 'good';

function NowPanel({ r }: { r: Report }) {
  const h = r.now.latest;
  const down = new Set(r.now.open.down.map((d) => d.dep));
  const upFor = (s: number) => dur(s * 1000);
  if (!h) return <p className="text-sm text-muted">{t('net.noSample', 'A primeira medição do servidor sai em até 30 s depois que ele liga.')}</p>;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8" data-testid="net-now">
      <Gauge
        label={t('net.gServer', 'Servidor')}
        value={`v${r.now.version}`}
        tone="good"
        hint={t('net.gServerHint', 'No ar há {{a}}. A VPS está ligada há {{b}}.', { a: upFor(r.now.uptimeS), b: upFor(r.now.hostUptimeS) })}
      />
      <Gauge
        label={t('net.gCpu', 'CPU da VPS')}
        value={num(h.cpuPct, '%')}
        tone={toneOf(h.cpuPct, 70, 85, 95)}
        hint={t('net.gCpuHint', 'Load {{l}} em {{c}} núcleos', { l: num(h.load1, '', 1), c: h.cpus ?? '?' })}
      />
      <Gauge
        label={t('net.gSteal', 'CPU roubada (Contabo)')}
        value={num(h.stealPct, '%', 1)}
        tone={toneOf(h.stealPct, 5, 10, 20)}
        hint={t('net.gStealHint', 'Parte da CPU que o provedor não entregou porque outras VMs da mesma máquina física estavam usando.')}
      />
      <Gauge label={t('net.gMem', 'Memória da VPS')} value={num(h.memPct, '%')} tone={toneOf(h.memPct, 80, 90, 95)} hint={h.swapMb ? t('net.gSwap', '{{n}} MB em swap', { n: h.swapMb }) : undefined} />
      <Gauge
        label={t('net.gLag', 'Atraso do app')}
        value={num(h.lagMs, ' ms')}
        tone={toneOf(h.lagMs, 50, 100, 200)}
        hint={t('net.gLagHint', 'Quanto o processo do escritório demora para atender. Acima de 100 ms tudo fica lento.')}
      />
      <Gauge
        label={t('net.gLivekit', 'LiveKit (áudio e vídeo)')}
        value={h.livekitMs === null ? t('net.down', 'fora do ar') : num(h.livekitMs, ' ms')}
        tone={h.livekitMs === null ? 'critical' : down.has('livekit') ? 'serious' : toneOf(h.livekitMs, 50, 200, 1000)}
      />
      <Gauge label={t('net.gDb', 'Banco de dados')} value={h.dbMs === null ? t('net.down', 'fora do ar') : num(h.dbMs, ' ms')} tone={h.dbMs === null ? 'critical' : toneOf(h.dbMs, 50, 200, 1000)} />
      <Gauge label={t('net.gPeople', 'Pessoas agora')} value={t('net.gPeopleV', '{{n}} online · {{c}} em call', { n: h.online, c: h.inCall })} tone="good" />
    </div>
  );
}

function DiagnosisList({ items }: { items: Diagnosis[] }) {
  const style = {
    error: { tone: STATUS.critical, icon: '✕', word: t('net.dError', 'Problema') },
    warn: { tone: STATUS.warning, icon: '!', word: t('net.dWarn', 'Atenção') },
    info: { tone: '#338ced', icon: 'i', word: t('net.dInfo', 'Informação') },
    ok: { tone: STATUS.good, icon: '✓', word: t('net.dOk', 'Tudo certo') },
  } as const;
  const where: Record<string, string> = {
    server: t('net.wServer', 'no servidor'),
    person: t('net.wPerson', 'na internet ou no computador da pessoa'),
    network: t('net.wNetwork', 'na rede da pessoa'),
    app: t('net.wApp', 'no uso do app'),
    none: '',
  };
  return (
    <ul className="space-y-2" data-testid="net-diagnosis">
      {items.map((d, i) => {
        const s = style[d.level];
        return (
          <li key={i} className="flex gap-3 rounded-xl border border-line bg-panel-2 p-3">
            <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold text-ink" style={{ background: s.tone }} aria-label={s.word}>
              {s.icon}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-stone-100">
                {d.title}
                {where[d.where] ? (
                  <span className="ml-2 text-[11px] font-normal text-muted">
                    · {t('net.likely', 'provável causa')} {where[d.where]}
                  </span>
                ) : null}
              </p>
              <p className="text-xs text-stone-300">{d.text}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------------------------
// Gráficos
// ---------------------------------------------------------------------------------------------

function Legend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap gap-3 text-[11px] text-muted">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

function niceMax(v: number): number {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** Quedas por hora (ou por dia), empilhadas por tipo. Passe o mouse para ver os números. */
function DropsChart({ r, clock }: { r: Report; clock: ReturnType<typeof useClock> }) {
  const [hover, setHover] = useState<number | null>(null);
  const b = r.buckets;
  const W = 1000;
  const H = 200;
  const padL = 40;
  const padB = 26;
  const padT = 12;
  const plotW = W - padL - 8;
  const plotH = H - padB - padT;
  const total = (x: Report['buckets'][number]) => GROUPS.reduce((n, g) => n + x[g], 0);
  const max = niceMax(Math.max(0, ...b.map(total)));
  const ticks = [0, max / 2, max];
  const n = b.length || 1;
  const slot = plotW / n;
  const barW = Math.max(2, Math.min(28, slot * 0.7));
  const y = (v: number) => padT + plotH - (v / max) * plotH;
  const daily = r.bucketMs >= 86400_000;
  const label = (ts: number) => (daily ? clock.dm(ts) : clock.hm(ts));
  const every = Math.max(1, Math.ceil(n / 12));
  const hb = hover !== null ? b[hover] : null;
  return (
    <div className="relative" data-testid="net-drops-chart">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={t('net.dropsChart', 'Quedas ao longo do tempo, por tipo')} onMouseLeave={() => setHover(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={padL} x2={W - 8} y1={y(v)} y2={y(v)} stroke="#2c2c36" strokeWidth={1} />
            <text x={padL - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="#9b9ba8">
              {Number.isInteger(v) ? v : v.toFixed(1)}
            </text>
          </g>
        ))}
        {b.map((x, i) => {
          const bx = padL + i * slot + (slot - barW) / 2;
          const parts = GROUPS.filter((g) => x[g] > 0);
          let acc = 0;
          return (
            <g key={x.t} onMouseEnter={() => setHover(i)}>
              <rect x={padL + i * slot} y={padT} width={slot} height={plotH} fill={hover === i ? 'rgba(215,184,112,0.07)' : 'transparent'} />
              {parts.map((g, k) => {
                const y0 = y(acc);
                acc += x[g];
                const y1 = y(acc);
                const h = Math.max(0, y0 - y1 - (k < parts.length - 1 ? 2 : 0));
                if (h < 0.5) return null;
                const top = k === parts.length - 1;
                const rr = top ? Math.min(4, h, barW / 2) : 0;
                const yy = y0 - h;
                return top ? (
                  <path key={g} d={`M${bx},${y0} V${yy + rr} Q${bx},${yy} ${bx + rr},${yy} H${bx + barW - rr} Q${bx + barW},${yy} ${bx + barW},${yy + rr} V${y0} Z`} fill={GROUP_COLOR[g]} />
                ) : (
                  <rect key={g} x={bx} y={yy} width={barW} height={h} fill={GROUP_COLOR[g]} />
                );
              })}
              {i % every === 0 ? (
                <text x={padL + i * slot + slot / 2} y={H - padB + 16} textAnchor="middle" fontSize={11} fill={hover === i ? '#d7b870' : '#9b9ba8'}>
                  {label(x.t)}
                </text>
              ) : null}
            </g>
          );
        })}
        <line x1={padL} x2={W - 8} y1={padT + plotH} y2={padT + plotH} stroke="#3a3a46" strokeWidth={1} />
      </svg>
      {hb && hover !== null ? (
        <div
          className="pointer-events-none absolute top-2 z-10 min-w-48 rounded-lg border border-line bg-ink/95 px-3 py-2 text-xs shadow-xl"
          style={{ left: `${Math.min(76, Math.max(2, ((padL + hover * slot + slot / 2) / W) * 100 - 8))}%` }}
        >
          <p className="mb-1 font-semibold text-gold">{daily ? clock.date(hb.t) : `${clock.date(hb.t)} ${clock.hm(hb.t)}–${clock.hm(hb.t + r.bucketMs)}`}</p>
          {GROUPS.map((g) => (
            <p key={g} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2 w-2 rounded-sm" style={{ background: GROUP_COLOR[g] }} />
                {NET_GROUP_LABEL[g]}
              </span>
              <span className="tabular-nums">{hb[g]}</span>
            </p>
          ))}
          <p className="mt-1 flex justify-between gap-4 border-t border-line pt-1 text-muted">
            <span>{t('ps.total', 'Total')}</span>
            <span className="tabular-nums">{total(hb)}</span>
          </p>
        </div>
      ) : null}
    </div>
  );
}

interface Series {
  key: keyof HealthSample;
  label: string;
  color: string;
}

/** Linhas da saúde do servidor no tempo (uma unidade por gráfico), com linha-guia e números ao passar o mouse. */
function HealthChart({
  rows,
  series,
  unit,
  fixedMax,
  from,
  to,
  clock,
  testId,
  downKey,
}: {
  rows: HealthSample[];
  series: Series[];
  unit: string;
  fixedMax?: number;
  from: number;
  to: number;
  clock: ReturnType<typeof useClock>;
  testId?: string;
  downKey?: keyof HealthSample;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 1000;
  const H = 190;
  const padL = 44;
  const padB = 24;
  const padT = 10;
  const plotW = W - padL - 8;
  const plotH = H - padB - padT;
  const vals = rows.flatMap((r) => series.map((s) => r[s.key])).filter((v): v is number => typeof v === 'number');
  const max = fixedMax ?? niceMax(Math.max(1, ...vals));
  const x = (ts: number) => padL + ((ts - from) / Math.max(1, to - from)) * plotW;
  const y = (v: number) => padT + plotH - (Math.min(v, max) / max) * plotH;
  const ticks = [0, max / 2, max];
  // quebra a linha onde faltam medições (servidor fora do ar) em vez de ligar os pontos
  const gap = Math.max(90_000, ((to - from) / Math.max(1, rows.length)) * 3);
  const path = (k: keyof HealthSample) => {
    let d = '';
    let prev: number | null = null;
    for (const r of rows) {
      const v = r[k];
      if (typeof v !== 'number') {
        prev = null;
        continue;
      }
      d += `${prev === null || r.at - prev > gap ? 'M' : 'L'}${x(r.at).toFixed(1)},${y(v).toFixed(1)}`;
      prev = r.at;
    }
    return d;
  };
  const span = to - from;
  const tickTs = Array.from({ length: 7 }, (_, i) => from + (span * i) / 6);
  const fmtX = (ts: number) => (span > 2 * 86400_000 ? clock.dm(ts) : clock.hm(ts));
  const hr = hover !== null ? rows[hover] : null;
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const ts = from + ((px - padL) / plotW) * span;
    let best = -1;
    let bd = Infinity;
    rows.forEach((r, i) => {
      const d = Math.abs(r.at - ts);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    setHover(best >= 0 ? best : null);
  };
  const downs = downKey ? rows.filter((r) => r[downKey] === null) : [];
  return (
    <div className="relative" data-testid={testId}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={series.map((s) => s.label).join(', ')} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={padL} x2={W - 8} y1={y(v)} y2={y(v)} stroke="#2c2c36" strokeWidth={1} />
            <text x={padL - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="#9b9ba8">
              {Math.round(v)}
              {unit === '%' ? '%' : ''}
            </text>
          </g>
        ))}
        {tickTs.map((ts, i) => (
          <text key={ts} x={x(ts)} y={H - 6} textAnchor={i === 0 ? 'start' : i === tickTs.length - 1 ? 'end' : 'middle'} fontSize={11} fill="#9b9ba8">
            {fmtX(ts)}
          </text>
        ))}
        {/* momentos em que o serviço não respondeu */}
        {downs.map((r) => (
          <rect key={r.at} x={x(r.at) - 2} y={padT} width={4} height={plotH} fill={STATUS.critical} opacity={0.55} />
        ))}
        {series.map((s) => (
          <path key={String(s.key)} d={path(s.key)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {hr ? (
          <g>
            <line x1={x(hr.at)} x2={x(hr.at)} y1={padT} y2={padT + plotH} stroke="#9b9ba8" strokeWidth={1} strokeDasharray="3 3" />
            {series.map((s) => (typeof hr[s.key] === 'number' ? <circle key={String(s.key)} cx={x(hr.at)} cy={y(hr[s.key] as number)} r={4} fill={s.color} stroke="#141418" strokeWidth={2} /> : null))}
          </g>
        ) : null}
        <line x1={padL} x2={W - 8} y1={padT + plotH} y2={padT + plotH} stroke="#3a3a46" strokeWidth={1} />
      </svg>
      {hr ? (
        <div
          className="pointer-events-none absolute top-1 z-10 min-w-44 rounded-lg border border-line bg-ink/95 px-3 py-2 text-xs shadow-xl"
          style={{ left: `${Math.min(76, Math.max(2, (x(hr.at) / W) * 100 - 8))}%` }}
        >
          <p className="mb-1 font-semibold text-gold">
            {clock.date(hr.at)} {clock.hm(hr.at)}
          </p>
          {series.map((s) => (
            <p key={String(s.key)} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2 w-2 rounded-sm" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="tabular-nums">
                {typeof hr[s.key] === 'number' ? `${num(hr[s.key] as number, '', unit === '%' ? 1 : 0)}${unit === '%' ? '%' : ` ${unit}`}` : t('net.noAnswer', 'sem resposta')}
              </span>
            </p>
          ))}
          <p className="mt-1 border-t border-line pt-1 text-muted">{t('net.peopleAt', '{{n}} online · {{c}} em call', { n: hr.online, c: hr.inCall })}</p>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Tabelas
// ---------------------------------------------------------------------------------------------

const TRANSPORT_LABEL: Record<string, string> = { udp: 'UDP', tcp: 'TCP', relay: 'Relay (TURN)' };

function PeopleTable({ people, onPick, selected }: { people: Person[]; onPick: (id: string | null) => void; selected: string }) {
  if (!people.length) return <Empty>{t('net.noPeople', 'Nenhuma queda nem medição de call no período.')}</Empty>;
  const lossTone = (v: number | null) => (v === null ? '' : v >= 5 ? 'text-red-300' : v >= 2 ? 'text-amber-300' : '');
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid="net-people">
        <thead className="border-b border-line text-left text-xs text-muted">
          <tr>
            <th className="px-3 py-2">{t('net.cPerson', 'Pessoa')}</th>
            <th className="px-3 py-2" title={t('net.cDropsHint', 'Quedas que a pessoa sentiu: conexão do escritório, áudio/vídeo e internet do computador')}>
              {t('net.cDrops', 'Quedas')}
            </th>
            <th className="px-3 py-2" title={t('net.cAutoHint', 'Quedas da conexão do escritório que voltaram sozinhas, sem sair da call')}>
              {t('net.cAuto', 'Voltou sozinho')}
            </th>
            <th className="px-3 py-2">{t('net.cDown', 'Tempo fora')}</th>
            <th className="px-3 py-2" title={t('net.cPingHint', 'Ping médio até o servidor de áudio e vídeo')}>
              {t('net.cPing', 'Ping')}
            </th>
            <th className="px-3 py-2" title={t('net.cLossHint', 'Pacotes perdidos no que a pessoa recebe / envia')}>
              {t('net.cLoss', 'Perda (rec./env.)')}
            </th>
            <th className="px-3 py-2" title={t('net.cConcealHint', 'Áudio que o navegador precisou remendar (o picotado)')}>
              {t('net.cConceal', 'Picote')}
            </th>
            <th className="px-3 py-2" title={t('net.cPoorHint', 'Medições com qualidade ruim')}>
              {t('net.cPoor', 'Call ruim')}
            </th>
            <th className="px-3 py-2">{t('net.cNet', 'Rede')}</th>
            <th className="px-3 py-2">{t('net.cApp', 'App')}</th>
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr
              key={p.subjectId}
              className={cx('cursor-pointer border-b border-line/60 last:border-0 hover:bg-panel-2', selected === p.subjectId && 'bg-gold/10')}
              onClick={() => onPick(selected === p.subjectId ? null : p.subjectId)}
              data-testid={`net-person-${p.name}`}
            >
              <td className="px-3 py-2 font-medium">{p.name}</td>
              <td className="px-3 py-2 tabular-nums">
                {p.drops ? (
                  <span title={t('net.dropsSplit', 'Escritório {{a}} · áudio/vídeo {{b}} · sem internet {{c}}', { a: p.officeDrops, b: p.avDrops, c: p.offline })}>
                    {p.drops}
                    <span className="ml-1 text-[11px] text-muted">
                      ({p.officeDrops}/{p.avDrops}/{p.offline})
                    </span>
                  </span>
                ) : (
                  '0'
                )}
                {p.otherSession ? (
                  <span className="ml-1 text-[11px] text-amber-300" title={t('net.twoPlaces', 'Abriu em dois lugares')}>
                    <Emo e="🔁" size={12} />
                    {p.otherSession}
                  </span>
                ) : null}
              </td>
              <td className="px-3 py-2 tabular-nums">{p.officeDrops ? `${p.resumed}/${p.officeDrops}` : '—'}</td>
              <td className="px-3 py-2 tabular-nums">{p.downMs ? dur(p.downMs) : '—'}</td>
              <td className="px-3 py-2 tabular-nums">{num(p.avgRttMs, ' ms')}</td>
              <td className="px-3 py-2 tabular-nums">
                <span className={lossTone(p.avgInLossPct)}>{num(p.avgInLossPct, '%', 1)}</span> / <span className={lossTone(p.avgOutLossPct)}>{num(p.avgOutLossPct, '%', 1)}</span>
              </td>
              <td className={cx('px-3 py-2 tabular-nums', lossTone(p.avgConcealPct))}>{num(p.avgConcealPct, '%', 1)}</td>
              <td className="px-3 py-2 tabular-nums">{num(p.poorPct, '%')}</td>
              <td className="px-3 py-2 text-xs">
                {p.transport ? (
                  <span
                    className={p.transport === 'udp' ? '' : 'text-amber-300'}
                    title={p.transport === 'udp' ? undefined : t('net.noUdp', 'A rede bloqueia UDP: o áudio trava a cada perda de pacote')}
                  >
                    {TRANSPORT_LABEL[p.transport]}
                  </span>
                ) : (
                  '—'
                )}
                {(p.cpuLimitedPct ?? 0) >= 50 ? (
                  <span className="ml-1 text-amber-300" title={t('net.cpuLimited', 'O vídeo enviado é reduzido por falta de CPU no computador')}>
                    · CPU
                  </span>
                ) : null}
              </td>
              <td className="px-3 py-2 text-xs text-muted">{p.client ? (CLIENT_LABEL[p.client] ?? p.client) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function sevBadge(s: NetSeverity) {
  return s === 'error' ? (
    <Badge color="red">✕ {t('net.sError', 'erro')}</Badge>
  ) : s === 'warn' ? (
    <Badge color="yellow">! {t('net.sWarn', 'alerta')}</Badge>
  ) : (
    <Badge color="gray">{t('net.sInfo', 'info')}</Badge>
  );
}

function detailText(e: NetEvent): string {
  const d = e.detail;
  if (!d) return '';
  const parts: string[] = [];
  if (d.code !== undefined && d.code !== null && !(e.reason ?? '').includes(String(d.code))) parts.push(`${t('net.code', 'código')} ${d.code}`);
  if (d.inCall === true) parts.push(t('net.wasInCall', 'estava em call'));
  if (typeof d.transport === 'string') parts.push(TRANSPORT_LABEL[d.transport] ?? d.transport);
  if (typeof d.net === 'string') parts.push(`${t('net.netType', 'rede')} ${d.net}`);
  if (typeof d.attempts === 'number') parts.push(t('net.attempts', '{{n}} tentativa(s)', { n: d.attempts }));
  if (typeof d.cpuPct === 'number') parts.push(`CPU ${num(d.cpuPct, '%')}`);
  if (typeof d.stealPct === 'number' && d.stealPct > 0) parts.push(`${t('net.steal', 'roubada')} ${num(d.stealPct, '%', 1)}`);
  if (typeof d.inLossPct === 'number') parts.push(`${t('net.loss', 'perda')} ${num(d.inLossPct, '%', 1)}`);
  if (typeof d.rttMs === 'number') parts.push(`ping ${d.rttMs} ms`);
  return parts.join(' · ');
}

function EventLog({ events, total, clock }: { events: NetEvent[]; total: number; clock: ReturnType<typeof useClock> }) {
  if (!events.length) return <Empty>{t('net.noEvents', 'Nada registrado com esses filtros no período.')}</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid="net-log">
        <thead className="border-b border-line text-left text-xs text-muted">
          <tr>
            <th className="px-3 py-2">{t('net.cDate', 'Data')}</th>
            <th className="px-3 py-2">{t('net.cTime', 'Hora')}</th>
            <th className="px-3 py-2">{t('net.cPerson', 'Pessoa')}</th>
            <th className="px-3 py-2">{t('net.cEvent', 'O que aconteceu')}</th>
            <th className="px-3 py-2">{t('net.cReason', 'Motivo')}</th>
            <th className="px-3 py-2">{t('net.cDuration', 'Duração')}</th>
            <th className="px-3 py-2">{t('net.cApp', 'App')}</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id} className="border-b border-line/60 align-top last:border-0" data-testid="net-log-row" data-kind={e.kind}>
              <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted">{clock.date(e.at)}</td>
              <td className="whitespace-nowrap px-3 py-2 tabular-nums">{clock.time(e.at)}</td>
              <td className="whitespace-nowrap px-3 py-2">{e.subjectName ?? (e.global ? <span className="text-muted">{t('net.server', 'Servidor')}</span> : '—')}</td>
              <td className="px-3 py-2">
                <span className="inline-flex items-start gap-2">
                  <span className="mt-1 inline-block h-2 w-2 shrink-0 rounded-sm" style={{ background: GROUP_COLOR[e.group] }} title={NET_GROUP_LABEL[e.group]} />
                  <span>
                    {e.icon} {e.label} <span className="ml-1">{sevBadge(e.severity)}</span>
                  </span>
                </span>
              </td>
              <td className="px-3 py-2 text-xs text-stone-300">
                {e.reason ?? '—'}
                {detailText(e) ? <p className="text-[11px] text-muted">{detailText(e)}</p> : null}
              </td>
              <td className="whitespace-nowrap px-3 py-2 tabular-nums">{dur(e.durationMs)}</td>
              <td className="whitespace-nowrap px-3 py-2 text-xs text-muted">{e.client ? (CLIENT_LABEL[e.client] ?? e.client) : e.source === 'server' ? t('net.srv', 'servidor') : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {total > events.length ? (
        <p className="mt-2 text-[11px] text-muted">{t('net.more', 'Mostrando os {{n}} mais recentes de {{t}}. Use os filtros ou o CSV para ver tudo.', { n: events.length, t: total })}</p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Página
// ---------------------------------------------------------------------------------------------

export function Network() {
  const { officeId, office, choose } = useOfficeChoice();
  const [period, setPeriod] = useState<Period>('24h');
  const [group, setGroup] = useState<NetGroup | ''>('');
  const [severity, setSeverity] = useState<NetSeverity | ''>('');
  const [dropsOnly, setDropsOnly] = useState(false);
  const [subject, setSubject] = useState('');
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const clock = useClock(office?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);

  const query = useMemo(() => {
    const to = Date.now();
    const p = new URLSearchParams({ from: String(to - PERIOD_MS[period]), to: String(to) });
    if (group) p.set('group', group);
    if (severity) p.set('severity', severity);
    if (subject) p.set('subject', subject);
    if (dropsOnly) p.set('drops', '1');
    return p.toString();
    // `tick` refaz o período até "agora" a cada atualização automática
  }, [period, group, severity, subject, dropsOnly, tick]);

  useEffect(() => {
    if (!officeId) return;
    let alive = true;
    api
      .get<Report>(`/api/offices/${officeId}/net?${query}`)
      .then((r) => {
        if (!alive) return;
        setData(r);
        setError('');
      })
      .catch((e) => alive && setError(errMsg(e)));
    return () => {
      alive = false;
    };
  }, [officeId, query]);

  // atualiza sozinho a cada 30 s (o servidor mede a cada 30 s)
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setData(null);
    setSubject('');
  }, [officeId]);

  const s = data?.summary;
  const personName = subject ? (data?.people.find((p) => p.subjectId === subject)?.name ?? '') : '';

  return (
    <Page
      title={t('admin.navNet', 'Conexão e quedas')}
      subtitle={t('net.subtitle', 'Cada queda com data, hora e motivo; saúde da VPS e qualidade da call. Atualiza a cada 30 s.')}
      actions={
        <>
          <OfficeSelect value={officeId} onChange={choose} />
          <div className="w-44">
            <Select value={period} onChange={(e) => setPeriod(e.target.value as Period)} aria-label={t('an.period', 'Período')} data-testid="net-period">
              <option value="1h">{t('net.p1h', 'Última hora')}</option>
              <option value="24h">{t('net.p24h', 'Últimas 24 horas')}</option>
              <option value="7d">{t('net.p7d', 'Últimos 7 dias')}</option>
              <option value="30d">{t('net.p30d', 'Últimos 30 dias')}</option>
            </Select>
          </div>
          <Button variant="ghost" onClick={() => setTick((n) => n + 1)}>
            {t('net.refresh', 'Atualizar')}
          </Button>
          {officeId ? (
            <a href={`/api/offices/${officeId}/net.csv?${query}`}>
              <Button variant="ghost">{t('an.csv', 'Exportar CSV')}</Button>
            </a>
          ) : null}
        </>
      }
    >
      {!officeId ? (
        <Empty>{t('inv.noOffice', 'Crie um escritório primeiro.')}</Empty>
      ) : !data ? (
        error ? (
          <p className="text-sm text-red-300">{error}</p>
        ) : (
          <Spinner />
        )
      ) : (
        <div className="space-y-5" data-testid="net-page">
          {error ? <p className="text-sm text-warn">{error}</p> : null}
          <Section title={t('net.nowTitle', 'Servidor agora')}>
            <NowPanel r={data} />
            {data.now.open.down.length || data.now.open.overloadSince || data.now.open.memLowSince ? (
              <p className="mt-3 rounded-lg border border-danger/50 bg-danger/10 px-3 py-2 text-xs text-red-200">
                {[
                  ...data.now.open.down.map((d) => t('net.openDown', '{{l}} sem responder desde {{h}}', { l: d.label, h: clock.time(d.since) })),
                  data.now.open.overloadSince
                    ? data.now.open.overloadKind === 'app_lag'
                      ? t('net.openAppLag', 'App do servidor lento desde {{h}} (VPS folgada)', { h: clock.time(data.now.open.overloadSince) })
                      : t('net.openOverload', 'VPS sobrecarregada desde {{h}}', { h: clock.time(data.now.open.overloadSince) })
                    : '',
                  data.now.open.memLowSince ? t('net.openMem', 'Pouca memória desde {{h}}', { h: clock.time(data.now.open.memLowSince) }) : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            ) : null}
          </Section>

          <Section title={t('net.diagTitle', 'O que parece estar causando as quedas')}>
            <DiagnosisList items={data.diagnosis} />
          </Section>

          {s ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="net-summary">
              <Tile label={t('net.tDrops', 'Quedas ({{n}} pessoa(s))', { n: s.peopleAffected })} value={String(s.drops)} tone={s.drops ? 'warning' : 'good'} />
              <Tile
                label={t('net.tAuto', 'Voltaram sozinhas, sem sair da call')}
                value={s.autoRecoverPct === null ? '—' : `${num(s.autoRecoverPct, '%')}`}
                hint={t('net.tAutoHint', '{{a}} de {{b}} quedas da conexão do escritório. {{c}} não voltaram em 30 s.', { a: s.resumed, b: s.wsDrops, c: s.lost })}
              />
              <Tile label={t('net.tDown', 'Tempo médio fora do ar')} value={dur(s.avgDownMs)} />
              <Tile label={t('net.tAv', 'Quedas do áudio e vídeo')} value={String(s.avDrops)} tone={s.avDrops ? 'warning' : 'good'} />
              <Tile
                label={t('net.tServer', 'Incidentes no servidor')}
                value={String(s.serverIncidents)}
                tone={s.serverIncidents ? 'serious' : 'good'}
                hint={s.serverDowntimeMs ? t('net.tServerHint', 'Fora do ar no total: {{d}}', { d: dur(s.serverDowntimeMs) }) : undefined}
              />
              <Tile label={t('net.tQuality', 'Perda média · ping médio')} value={`${num(s.avgLossPct, '%', 1)} · ${num(s.avgRttMs, ' ms')}`} />
            </div>
          ) : null}

          <Section title={t('net.chartTitle', 'Quedas ao longo do tempo')} right={<Legend items={GROUPS.map((g) => ({ color: GROUP_COLOR[g], label: NET_GROUP_LABEL[g] }))} />}>
            <DropsChart r={data} clock={clock} />
          </Section>

          <Section title={t('net.healthTitle', 'Saúde da VPS')} right={<span className="text-[11px] text-muted">{t('net.healthNote', 'Faixas vermelhas: o serviço não respondeu')}</span>}>
            {data.health.length < 2 ? (
              <p className="text-sm text-muted">{t('net.healthEmpty', 'Ainda não há medições suficientes neste período.')}</p>
            ) : (
              <div className="space-y-5">
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <p className="text-xs text-stone-300">{t('net.usePct', 'Uso (%)')}</p>
                    <Legend
                      items={[
                        { color: '#338ced', label: t('net.lCpu', 'CPU') },
                        { color: '#e76624', label: t('net.lSteal', 'CPU roubada') },
                        { color: '#00a888', label: t('net.lMem', 'Memória') },
                      ]}
                    />
                  </div>
                  <HealthChart
                    rows={data.health}
                    from={data.from}
                    to={data.to}
                    clock={clock}
                    unit="%"
                    fixedMax={100}
                    testId="net-health-use"
                    series={[
                      { key: 'cpuPct', label: t('net.lCpu', 'CPU'), color: '#338ced' },
                      { key: 'stealPct', label: t('net.lSteal', 'CPU roubada'), color: '#e76624' },
                      { key: 'memPct', label: t('net.lMem', 'Memória'), color: '#00a888' },
                    ]}
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <p className="text-xs text-stone-300">{t('net.respMs', 'Tempo de resposta (ms)')}</p>
                    <Legend
                      items={[
                        { color: '#338ced', label: t('net.lLag', 'Atraso do app') },
                        { color: '#e76624', label: t('net.lLivekit', 'LiveKit') },
                      ]}
                    />
                  </div>
                  <HealthChart
                    rows={data.health}
                    from={data.from}
                    to={data.to}
                    clock={clock}
                    unit="ms"
                    testId="net-health-ms"
                    downKey="livekitMs"
                    series={[
                      { key: 'lagMs', label: t('net.lLag', 'Atraso do app'), color: '#338ced' },
                      { key: 'livekitMs', label: t('net.lLivekit', 'LiveKit'), color: '#e76624' },
                    ]}
                  />
                </div>
              </div>
            )}
          </Section>

          <Section title={t('net.peopleTitle', 'Por pessoa')} right={<span className="text-[11px] text-muted">{t('net.peopleHint', 'Clique numa pessoa para ver só o registro dela')}</span>}>
            <PeopleTable people={data.people} selected={subject} onPick={(id) => setSubject(id ?? '')} />
          </Section>

          <Section
            title={t('net.logTitle', 'Registro de eventos')}
            testId="net-log-section"
            right={
              <div className="flex flex-wrap items-center gap-2">
                {subject ? (
                  <button type="button" className="rounded-full bg-gold/15 px-3 py-1 text-xs text-gold" onClick={() => setSubject('')}>
                    {personName} ✕
                  </button>
                ) : null}
                <div className="w-56">
                  <Select value={group} onChange={(e) => setGroup(e.target.value as NetGroup | '')} aria-label={t('net.fGroup', 'Tipo')} data-testid="net-filter-group">
                    <option value="">{t('net.fAll', 'Todos os tipos')}</option>
                    {GROUPS.map((g) => (
                      <option key={g} value={g}>
                        {NET_GROUP_LABEL[g]}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="w-44">
                  <Select value={severity} onChange={(e) => setSeverity(e.target.value as NetSeverity | '')} className="w-44" aria-label={t('net.fSeverity', 'Gravidade')}>
                    <option value="">{t('net.fAllSev', 'Toda gravidade')}</option>
                    <option value="warn">{t('net.fWarn', 'Alertas e erros')}</option>
                    <option value="error">{t('net.fError', 'Só erros')}</option>
                  </Select>
                </div>
                <Toggle checked={dropsOnly} onChange={setDropsOnly} label={t('net.fDrops', 'Só quedas')} />
              </div>
            }
          >
            <EventLog events={data.events} total={data.totalEvents} clock={clock} />
          </Section>

          <p className="text-[11px] text-muted">
            {t(
              'net.legend',
              'Como ler: “Conexão com o escritório caiu” é o app perdendo a ligação com o servidor; desde a versão 1.11 a pessoa continua no escritório e na call por até 30 s enquanto o app reconecta (“Reconectou sozinho”). “Áudio e vídeo reconectando/caíram” vem do LiveKit. “CPU roubada” é a CPU que a Contabo não entregou à VPS. Ping acima de 300 ms, perda acima de 5% ou picote acima de 5% deixam a call ruim. Quando várias pessoas caem no mesmo minuto o problema é do servidor; quando só uma cai, é a internet dela.',
            )}
          </p>
        </div>
      )}
    </Page>
  );
}
