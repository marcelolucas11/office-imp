// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { NET_KIND, rtcSampleIsPoor, wsCloseLabel, type HealthSample, type NetKind } from '@office-imp/shared';
import { diagnose, fmtDur, lagCause, netCsv, overloadReason, type NetEventRow, type NetPersonRow } from '../src/services/telemetry';

const ev = (kind: NetKind, at: number, subjectId: string | null, extra: Partial<NetEventRow> = {}): NetEventRow => ({
  id: `${kind}-${at}-${subjectId}`,
  at,
  kind,
  label: NET_KIND[kind].label,
  icon: NET_KIND[kind].icon,
  group: NET_KIND[kind].group,
  severity: NET_KIND[kind].severity,
  source: 'server',
  subjectId,
  subjectName: subjectId,
  client: 'mac',
  durationMs: null,
  reason: null,
  detail: null,
  global: subjectId === null,
  ...extra,
});

const person = (id: string, drops: number, extra: Partial<NetPersonRow> = {}): NetPersonRow => ({
  subjectId: id,
  name: id,
  client: 'mac',
  drops,
  officeDrops: drops,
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
  ...extra,
});

const hs = (cpuPct: number, stealPct: number): HealthSample => ({ at: 0, cpuPct, stealPct, iowaitPct: 0, load1: 1, cpus: 4, memPct: 50, swapMb: 0, lagMs: 5, rssMb: 200, livekitMs: 2, dbMs: 1, redisMs: 1, online: 5, inCall: 2 });

describe('diagnóstico de conexão', () => {
  const T = Date.UTC(2026, 11, 1, 15);

  it('várias pessoas caindo no mesmo minuto apontam para o servidor', () => {
    const all = [ev('ws_drop', T, 'ana'), ev('ws_drop', T + 10_000, 'bia'), ev('ws_drop', T + 30_000, 'caio'), ev('ws_drop', T + 3600_000, 'ana')];
    const d = diagnose(all, [person('ana', 2), person('bia', 1), person('caio', 1)], [], { drops: 4, wsDrops: 4, resumed: 0 });
    expect(d[0]).toMatchObject({ level: 'error', where: 'server' });
    expect(d[0].title).toContain('coletiva');
  });

  it('quedas durante um reinício do servidor não contam como coletivas', () => {
    const all = [ev('server_restart', T, null, { durationMs: 8000 }), ev('ws_drop', T + 1000, 'ana'), ev('ws_drop', T + 1000, 'bia'), ev('ws_drop', T + 1000, 'caio')];
    const d = diagnose(all, [], [], { drops: 3, wsDrops: 3, resumed: 0 });
    expect(d.some((x) => x.title.includes('coletiva'))).toBe(false);
    expect(d.some((x) => x.title.includes('reiniciou'))).toBe(true);
  });

  it('uma pessoa caindo muito mais que as outras aponta para a internet dela', () => {
    const d = diagnose([], [person('Ana', 9), person('Bia', 1), person('Caio', 1)], [], { drops: 11, wsDrops: 11, resumed: 0 });
    expect(d.find((x) => x.where === 'person')?.title).toContain('Ana: 9 quedas');
    expect(d.some((x) => x.title.startsWith('Bia'))).toBe(false);
  });

  it('CPU roubada pela Contabo e CPU no limite', () => {
    const rows = [...Array.from({ length: 18 }, () => hs(95, 30)), hs(40, 2), hs(40, 2)];
    const d = diagnose([], [], rows, { drops: 0, wsDrops: 0, resumed: 0 });
    expect(d.some((x) => x.title.includes('CPU roubada'))).toBe(true);
    expect(d.some((x) => x.title.includes('CPU da VPS no limite'))).toBe(true);
  });

  it('sem nada, diz que está tudo bem', () => {
    expect(diagnose([], [], [], { drops: 0, wsDrops: 0, resumed: 0 })).toEqual([expect.objectContaining({ level: 'ok' })]);
  });
});

describe('formatos', () => {
  it('motivo da queda, duração, amostra ruim e CSV', () => {
    expect(wsCloseLabel(1006)).toContain('sem aviso');
    expect(fmtDur(2500)).toBe('3 s');
    expect(fmtDur(125_000)).toBe('2 min 5 s');
    expect(fmtDur(3_900_000)).toBe('1 h 5 min');
    expect(rtcSampleIsPoor({ inLossPct: 9, outLossPct: 0, concealPct: 0, rttMs: 80, jitterMs: 10, quality: 'good' })).toEqual(['perda de 9% ao receber']);
    expect(rtcSampleIsPoor({ inLossPct: 0, outLossPct: 0, concealPct: 0, rttMs: 80, jitterMs: 10, quality: 'good' })).toEqual([]);
    const csv = netCsv([ev('ws_drop', Date.UTC(2026, 11, 1, 15, 4, 5), 'ana', { reason: '=cmd', durationMs: 1500 })]);
    expect(csv).toContain("'=cmd");
    expect(csv).toContain('01/12/2026;12:04:05;ana');
  });
});

describe('app do servidor engasgando com a VPS folgada', () => {
  const base: HealthSample = { at: 0, cpuPct: 5, stealPct: 0, iowaitPct: 0.3, load1: 1.5, cpus: 8, memPct: 9, swapMb: 0, lagMs: 230, rssMb: 300, livekitMs: 2, dbMs: 1, redisMs: 1, online: 2, inCall: 0 };
  it('aponta o motivo provável pelas medições do processo', () => {
    expect(lagCause({ ...base, gcMs: 2500, gcMaxMs: 180, heapMb: 400, appCpuPct: 20 })).toMatch(/coleta de memória/);
    expect(lagCause({ ...base, gcMs: 10, gcMaxMs: 3, appCpuPct: 95 })).toMatch(/próprio app ocupado/);
    expect(lagCause({ ...base, gcMs: 10, gcMaxMs: 3, appCpuPct: 2, psiIo: 35 })).toMatch(/esperando o disco/);
    expect(lagCause({ ...base, gcMs: 10, gcMaxMs: 3, appCpuPct: 2, psiIo: 0, psiMem: 0, psiCpu: 0 })).toMatch(/parado esperando algo fora dele/);
    // amostras antigas, sem as medições novas
    expect(lagCause(base)).toBeNull();
    expect(overloadReason({ ...base, appCpuPct: 95 })).toBe('app travando 230 ms (o próprio app ocupado: 95% de um núcleo)');
  });

  it('o diagnóstico mostra os engasgos na hora cheia e na meia hora', () => {
    const at = (h: number, m: number) => Date.UTC(2026, 11, 16, h + 3, m, 20);
    const lags = [at(13, 0), at(19, 30), at(21, 30), at(22, 30), at(10, 17)].map((t) => ev('app_lag', t, null, { reason: 'app travando 230 ms' }));
    const d = diagnose(lags, [], [], { drops: 0, wsDrops: 0, resumed: 0 });
    const item = d.find((x) => x.title.includes('engasgou 5 vez'));
    expect(item?.text).toMatch(/4 de 5 foram perto da hora cheia ou da meia hora/);
    expect(item?.text).toMatch(/não é falta de plano/);
  });
});
