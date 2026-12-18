// SPDX-License-Identifier: AGPL-3.0-only
import type { FastifyInstance } from 'fastify';
import { CLIENT_NET_KINDS, type ClientNetKind, type NetGroup, type NetKind, type NetSeverity } from '@office-imp/shared';
import { db, schema } from '../db';
import { canEnterOffice, requireOfficeAdmin, requireSubject } from '../lib/auth';
import { newId } from '../lib/crypto';
import { forbidden } from '../lib/errors';
import { parse, z } from '../lib/validate';
import { getOffice } from '../services/offices';
import { CSV_MAX_EVENTS, SLEEP_EXPLAINS, health, logNet, netCsv, netReport, sleepWindows, type NetFilter } from '../services/telemetry';

const CLIENTS = ['mac', 'win', 'linux', 'web'] as const;
const num = (max: number) => z.number().finite().min(0).max(max).nullable().optional();

const sampleSchema = z.object({
  at: z.number().finite(),
  rttMs: num(60_000),
  jitterMs: num(60_000),
  inLossPct: num(100),
  outLossPct: num(100),
  concealPct: num(100),
  outKbps: num(1_000_000),
  transport: z.enum(['udp', 'tcp', 'relay']).nullable().optional(),
  quality: z.enum(['excellent', 'good', 'poor', 'lost', 'unknown']).nullable().optional(),
  limit: z.enum(['cpu', 'bandwidth', 'other', 'none']).nullable().optional(),
  wsRttMs: num(60_000),
  net: z.string().max(20).nullable().optional(),
});

const bodySchema = z.object({
  officeId: z.string().max(80),
  client: z.enum(CLIENTS).optional(),
  events: z
    .array(
      z.object({
        kind: z.string().max(40),
        at: z.number().finite(),
        durationMs: z.number().finite().min(0).max(7 * 86400_000).nullable().optional(),
        reason: z.string().max(300).nullable().optional(),
        detail: z.record(z.string(), z.unknown()).nullable().optional(),
      }),
    )
    .max(50)
    .default([]),
  samples: z.array(sampleSchema).max(30).default([]),
});

const pct10 = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 10));
const int = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v));

export async function telemetryRoutes(app: FastifyInstance) {
  /**
   * O app de cada pessoa manda, em lotes, o que ele vê: o áudio/vídeo reconectando, a internet do
   * computador caindo, e a qualidade da call a cada 30 s. Eventos guardados no aparelho durante uma
   * queda chegam aqui quando a conexão volta (por isso aceita horários das últimas 24 h).
   */
  app.post('/api/telemetry', { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } }, async (req) => {
    const s = requireSubject(req);
    const body = parse(bodySchema, req.body);
    if (!canEnterOffice(s, body.officeId).ok) throw forbidden('Sem acesso a este escritório.');
    const now = Date.now();
    const okAt = (at: number) => at <= now + 60_000 && at >= now - 86400_000;
    const client = body.client ?? null;
    // eventos guardados durante uma suspensão chegam depois de o app contar que dormiu: não são queda
    const slept = body.events.some((e) => SLEEP_EXPLAINS.includes(e.kind as NetKind)) ? await sleepWindows(s.id, now) : [];
    let n = 0;
    for (const e of body.events) {
      if (!CLIENT_NET_KINDS.includes(e.kind as ClientNetKind) || !okAt(e.at)) continue;
      if (SLEEP_EXPLAINS.includes(e.kind as NetKind) && slept.some((w) => e.at >= w.from && e.at <= w.to)) continue;
      // detalhes pequenos: nada de despejar objetos grandes no banco
      const detail = e.detail && JSON.stringify(e.detail).length <= 2000 ? e.detail : null;
      await logNet({
        officeId: body.officeId,
        subjectId: s.id,
        subjectName: s.name,
        at: Math.min(now, e.at),
        kind: e.kind as ClientNetKind,
        source: 'client',
        client,
        durationMs: e.durationMs ?? null,
        reason: e.reason ?? null,
        detail,
      });
      n++;
    }
    const rows = body.samples
      .filter((x) => okAt(x.at))
      .map((x) => ({
        id: newId(),
        officeId: body.officeId,
        subjectId: s.id,
        at: Math.min(now, Math.round(x.at)),
        client,
        rttMs: int(x.rttMs),
        jitterMs: int(x.jitterMs),
        inLoss: pct10(x.inLossPct),
        outLoss: pct10(x.outLossPct),
        conceal: pct10(x.concealPct),
        outKbps: int(x.outKbps),
        transport: x.transport ?? null,
        quality: x.quality ?? null,
        limit: x.limit ?? null,
        wsRttMs: int(x.wsRttMs),
        net: x.net ?? null,
      }));
    if (rows.length) await db().insert(schema.rtcSamples).values(rows);
    return { ok: true, events: n, samples: rows.length };
  });

  const filterOf = (q: Record<string, string | undefined>): NetFilter => ({
    group: (['office', 'av', 'network', 'server'] as NetGroup[]).includes(q.group as NetGroup) ? (q.group as NetGroup) : '',
    severity: (['info', 'warn', 'error'] as NetSeverity[]).includes(q.severity as NetSeverity) ? (q.severity as NetSeverity) : '',
    subjectId: q.subject || undefined,
    dropsOnly: q.drops === '1',
  });

  /** Painel do ADM → Conexão e quedas. */
  app.get('/api/offices/:id/net', async (req) => {
    const { id } = req.params as { id: string };
    requireOfficeAdmin(req, id, 'analytics.view');
    const q = req.query as Record<string, string | undefined>;
    const office = await getOffice(id).catch(() => null);
    return netReport(id, q.from, q.to, filterOf(q), office?.timezone);
  });

  app.get('/api/offices/:id/net.csv', async (req, reply) => {
    const { id } = req.params as { id: string };
    requireOfficeAdmin(req, id, 'analytics.view');
    const q = req.query as Record<string, string | undefined>;
    const office = await getOffice(id).catch(() => null);
    const r = await netReport(id, q.from, q.to, filterOf(q), office?.timezone, CSV_MAX_EVENTS);
    const day = (t: number) => new Date(t).toISOString().slice(0, 10);
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="conexao-${day(r.from)}_${day(r.to)}.csv"`);
    return netCsv(r.events, office?.timezone ?? 'America/Sao_Paulo');
  });

  /** Saúde do servidor agora (atualizado a cada 30 s). */
  app.get('/api/offices/:id/net/now', async (req) => {
    const { id } = req.params as { id: string };
    requireOfficeAdmin(req, id, 'analytics.view');
    return health.snapshot();
  });
}
