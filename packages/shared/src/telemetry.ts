// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Telemetria de conexão: quedas, reconexões, qualidade da call e saúde do servidor.
 * Os eventos aparecem no Painel do ADM → Conexão e quedas, com data, hora, motivo e duração.
 */

export type NetSeverity = 'info' | 'warn' | 'error';
export type NetGroup = 'office' | 'av' | 'network' | 'server';

/** Eventos que o próprio servidor registra. */
export type ServerNetKind =
  | 'ws_drop'
  | 'ws_resumed'
  | 'ws_lost'
  | 'ws_rejoin'
  | 'sleep'
  | 'other_session'
  | 'server_start'
  | 'server_restart'
  | 'server_crash'
  | 'server_update'
  | 'dep_down'
  | 'dep_up'
  | 'overload'
  | 'overload_end'
  | 'app_lag'
  | 'app_lag_end'
  | 'mem_low'
  | 'mem_ok';

/** Eventos que o app (navegador ou desktop) informa. */
export type ClientNetKind =
  | 'rtc_reconnecting'
  | 'rtc_reconnected'
  | 'rtc_disconnected'
  | 'rtc_connect_fail'
  | 'rtc_connect_slow'
  | 'rtc_poor'
  | 'rtc_poor_end'
  | 'rtc_tcp'
  | 'net_offline'
  | 'net_online'
  | 'device_error'
  | 'ws_weak';

export type NetKind = ServerNetKind | ClientNetKind;

export const CLIENT_NET_KINDS: ClientNetKind[] = [
  'rtc_reconnecting',
  'rtc_reconnected',
  'rtc_disconnected',
  'rtc_connect_fail',
  'rtc_connect_slow',
  'rtc_poor',
  'rtc_poor_end',
  'rtc_tcp',
  'net_offline',
  'net_online',
  'device_error',
  'ws_weak',
];

export interface NetKindInfo {
  label: string;
  icon: string;
  severity: NetSeverity;
  group: NetGroup;
  /** Conta como queda no resumo (algo que a pessoa sentiu como "caiu"). */
  drop?: boolean;
}

export const NET_KIND: Record<NetKind, NetKindInfo> = {
  ws_drop: { label: 'Conexão com o escritório caiu', icon: '📶', severity: 'warn', group: 'office', drop: true },
  ws_resumed: { label: 'Reconectou sozinho, sem sair da call', icon: '🔄', severity: 'info', group: 'office' },
  ws_lost: { label: 'Não voltou a tempo: saiu do escritório', icon: '🚫', severity: 'error', group: 'office' },
  ws_rejoin: { label: 'Voltou entrando de novo no escritório', icon: '↩️', severity: 'info', group: 'office' },
  ws_weak: { label: 'O app perdeu a conexão com o escritório', icon: '📶', severity: 'warn', group: 'office' },
  sleep: { label: 'O computador dormiu (tampa ou suspensão)', icon: '💤', severity: 'info', group: 'office' },
  other_session: { label: 'Abriu o escritório em outro lugar (a sessão anterior caiu)', icon: '🔁', severity: 'warn', group: 'office', drop: true },
  rtc_reconnecting: { label: 'Áudio e vídeo reconectando', icon: '🎧', severity: 'warn', group: 'av', drop: true },
  rtc_reconnected: { label: 'Áudio e vídeo voltaram', icon: '✅', severity: 'info', group: 'av' },
  rtc_disconnected: { label: 'Áudio e vídeo caíram', icon: '🔇', severity: 'error', group: 'av', drop: true },
  rtc_connect_fail: { label: 'Não conseguiu conectar o áudio e vídeo', icon: '⛔', severity: 'error', group: 'av', drop: true },
  rtc_connect_slow: { label: 'Áudio e vídeo demoraram para conectar', icon: '🐢', severity: 'warn', group: 'av' },
  rtc_poor: { label: 'Qualidade ruim na call (áudio picotando ou atrasado)', icon: '📉', severity: 'warn', group: 'av' },
  rtc_poor_end: { label: 'Qualidade da call voltou ao normal', icon: '📈', severity: 'info', group: 'av' },
  rtc_tcp: { label: 'Rede sem UDP: áudio e vídeo indo por TCP (pior)', icon: '🧱', severity: 'warn', group: 'network' },
  net_offline: { label: 'O computador ficou sem internet', icon: '🌐', severity: 'warn', group: 'network', drop: true },
  net_online: { label: 'A internet do computador voltou', icon: '🌐', severity: 'info', group: 'network' },
  device_error: { label: 'Erro no microfone ou na câmera', icon: '🎙️', severity: 'warn', group: 'av' },
  server_start: { label: 'Servidor iniciado', icon: '🟢', severity: 'info', group: 'server' },
  server_restart: { label: 'Servidor reiniciado', icon: '🛠️', severity: 'warn', group: 'server', drop: true },
  server_crash: { label: 'Servidor caiu e reiniciou sozinho', icon: '💥', severity: 'error', group: 'server', drop: true },
  server_update: { label: 'Atualização do servidor iniciada', icon: '⬆️', severity: 'info', group: 'server' },
  dep_down: { label: 'Serviço interno parou de responder', icon: '🔴', severity: 'error', group: 'server' },
  dep_up: { label: 'Serviço interno voltou', icon: '🟢', severity: 'info', group: 'server' },
  overload: { label: 'VPS sobrecarregada', icon: '🔥', severity: 'warn', group: 'server' },
  overload_end: { label: 'VPS voltou ao normal', icon: '🧊', severity: 'info', group: 'server' },
  app_lag: { label: 'App do servidor engasgou (VPS folgada)', icon: '🐌', severity: 'warn', group: 'server' },
  app_lag_end: { label: 'App do servidor voltou ao normal', icon: '🧊', severity: 'info', group: 'server' },
  mem_low: { label: 'Pouca memória livre na VPS', icon: '🧠', severity: 'warn', group: 'server' },
  mem_ok: { label: 'Memória da VPS voltou ao normal', icon: '🧠', severity: 'info', group: 'server' },
};

export const NET_GROUP_LABEL: Record<NetGroup, string> = {
  office: 'Conexão com o escritório',
  av: 'Áudio e vídeo',
  network: 'Internet da pessoa',
  server: 'Servidor (VPS)',
};

export const DEP_LABEL: Record<string, string> = {
  livekit: 'LiveKit (servidor de áudio e vídeo)',
  postgres: 'Banco de dados (PostgreSQL)',
  redis: 'Redis (filas e LiveKit)',
};

/** Códigos de fechamento do WebSocket do escritório, em palavras. */
export function wsCloseLabel(code: number | null | undefined): string {
  switch (code) {
    case 1000:
      return 'fechamento normal';
    case 1001:
      return 'a página ou o app fechou ou recarregou';
    case 1005:
      return 'fechada sem código';
    case 1006:
      return 'caiu sem aviso (internet, Wi-Fi, proxy ou o app parou de responder)';
    case 1008:
      return 'recusada pelo servidor';
    case 1011:
      return 'erro no servidor';
    case 1012:
    case 4001:
      return 'o servidor reiniciou';
    case 4002:
      return 'erro no app';
    default:
      return code ? `código ${code}` : 'sem código';
  }
}

/** Motivos do LiveKit para encerrar a conexão de áudio e vídeo (DisconnectReason). */
export const RTC_DISCONNECT_LABEL: Record<number, string> = {
  0: 'motivo desconhecido',
  1: 'o próprio app saiu',
  2: 'a mesma pessoa entrou de novo (outra aba ou aparelho)',
  3: 'o servidor de áudio e vídeo reiniciou',
  4: 'removido da sala (saiu da área ou foi removido)',
  5: 'a sala foi fechada',
  6: 'estado inconsistente',
  7: 'falhou ao entrar',
  8: 'migração de servidor',
  9: 'o canal de controle (sinalização) caiu',
  10: 'a sala foi fechada',
  14: 'tempo esgotado ao conectar',
  15: 'a mídia (UDP/TCP) não passou',
};

/** Uma amostra de qualidade da call, medida no app a cada 30 s. */
export interface RtcSample {
  at: number;
  /** Ping até o servidor de mídia (ms). */
  rttMs: number | null;
  /** Variação de atraso do áudio recebido (ms). */
  jitterMs: number | null;
  /** Pacotes perdidos no que a pessoa recebe (%). */
  inLossPct: number | null;
  /** Pacotes perdidos no que a pessoa envia (%), medido pelo servidor. */
  outLossPct: number | null;
  /** Áudio "remendado" pelo navegador por falta de pacotes (%), o picotado/robótico que se ouve. */
  concealPct: number | null;
  /** Banda de envio que a rede aguenta (kbps). */
  outKbps: number | null;
  /** Como a mídia passa: UDP direto, TCP ou por relay (TURN). */
  transport: 'udp' | 'tcp' | 'relay' | null;
  /** Qualidade que o LiveKit calcula para a pessoa. */
  quality: 'excellent' | 'good' | 'poor' | 'lost' | 'unknown' | null;
  /** O que limitou o vídeo enviado: 'cpu' (computador fraco), 'bandwidth' (internet), 'none' (nada); null = sem vídeo. */
  limit: 'cpu' | 'bandwidth' | 'other' | 'none' | null;
  /** Ping da conexão do escritório (ms). */
  wsRttMs: number | null;
  /** Tipo de rede informado pelo navegador (ex.: '4g', 'wifi'). */
  net: string | null;
}

/** Limites de "call ruim": passou de algum, a amostra conta como ruim. */
export const RTC_POOR = { lossPct: 5, concealPct: 5, rttMs: 400, jitterMs: 60 };

export function rtcSampleIsPoor(s: Pick<RtcSample, 'inLossPct' | 'outLossPct' | 'concealPct' | 'rttMs' | 'jitterMs' | 'quality'>): string[] {
  const why: string[] = [];
  if ((s.inLossPct ?? 0) >= RTC_POOR.lossPct) why.push(`perda de ${Math.round(s.inLossPct!)}% ao receber`);
  if ((s.outLossPct ?? 0) >= RTC_POOR.lossPct) why.push(`perda de ${Math.round(s.outLossPct!)}% ao enviar`);
  if ((s.concealPct ?? 0) >= RTC_POOR.concealPct) why.push(`${Math.round(s.concealPct!)}% do áudio picotado`);
  if ((s.rttMs ?? 0) >= RTC_POOR.rttMs) why.push(`ping de ${Math.round(s.rttMs!)} ms`);
  if ((s.jitterMs ?? 0) >= RTC_POOR.jitterMs) why.push(`oscilação de ${Math.round(s.jitterMs!)} ms`);
  if (s.quality === 'lost') why.push('conexão perdida segundo o LiveKit');
  return why;
}

/** Uma amostra de saúde do servidor, a cada 30 s. */
export interface HealthSample {
  at: number;
  /** Uso de CPU da VPS inteira (%). */
  cpuPct: number | null;
  /** CPU "roubada" pelo provedor (outras VMs na mesma máquina física) (%). */
  stealPct: number | null;
  /** Espera por disco (%). */
  iowaitPct: number | null;
  load1: number | null;
  cpus: number | null;
  /** Memória da VPS em uso (%), sem contar cache. */
  memPct: number | null;
  swapMb: number | null;
  /** Atraso do processo do app (ms): acima de ~100 ms tudo no escritório fica lento. */
  lagMs: number | null;
  /** Maior pausa única do app no intervalo (ms). */
  maxLagMs?: number | null;
  rssMb: number | null;
  /** Memória do JavaScript em uso (MB). */
  heapMb?: number | null;
  /** CPU usada pelo próprio app (% de um núcleo). Baixa com atraso alto = o app estava esperando algo. */
  appCpuPct?: number | null;
  /** Tempo parado em coleta de memória (GC) no intervalo, e a maior parada (ms). */
  gcMs?: number | null;
  gcMaxMs?: number | null;
  /** % do tempo em que o container do app ficou esperando CPU, memória ou disco (Linux PSI, média de 10 s). */
  psiCpu?: number | null;
  psiMem?: number | null;
  psiIo?: number | null;
  /** Tempo de resposta (ms); null = não respondeu. */
  livekitMs: number | null;
  dbMs: number | null;
  redisMs: number | null;
  online: number;
  inCall: number;
}
