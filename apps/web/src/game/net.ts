// SPDX-License-Identifier: AGPL-3.0-only
import { Client, type Room } from 'colyseus.js';
import { DIRS, WAVE_COOLDOWN_MS, applyDeskLooks, deskLooksKey, doorDistance, type AvView, type ChatMessage, type DeskInfo, type DeskItem, type MapObject, type OfficeMap, type PlayerState, type TrackedStatus } from '@office-imp/shared';
import { api, ApiError, errMsg } from '../lib/api';
import { t } from '../lib/i18n';
import { desktop, toast } from '../lib/session';
import { bus } from './bus';
import { resetGame, useGame } from './store';
import { telemetry } from '../lib/telemetry';
import { markWaveSent, receiveWave, sendWave } from './waves';

const NOTICES: Record<string, (d: any) => string> = {
  area_full: () => t('notice.areaFull', 'Esta sala está cheia.'),
  area_staff_only: () => t('notice.staffOnly', 'Área somente para a equipe.'),
  teleport_blocked: () => t('notice.teleportBlocked', 'Não foi possível ir até lá.'),
  wave_dnd: (d) => t('notice.waveDnd', '{{name}} está em "Não incomodar".', { name: d.name }),
  wave_sent: (d) => t('notice.waveSent', 'Você acenou para {{name}}.', { name: d.name }),
  wave_wait: (d) => t('wave.wait', 'Espere {{n}} s para acenar de novo para {{name}}.', { n: d.seconds, name: d.name }),
  door_blocked: () => t('notice.doorBlocked', 'Tem alguém na porta. Espere a pessoa passar para fechar.'),
  door_closed: () => t('notice.doorClosed', 'A porta está fechada. Aperte X perto dela para abrir.'),
  desk_taken: () => t('notice.deskTaken', 'Esta mesa já tem dono.'),
  desk_reserved: () => t('notice.deskReserved', 'Esta mesa é da sala dos sócios.'),
  desk_item_sent: (d) => t('notice.deskItemSent', 'Entregue na mesa de {{name}}.', { name: d.name }),
  decor_invalid: () => t('notice.decorInvalid', 'Não dá para colocar isso aí. Use a área da sua mesa.'),
  desk_look_invalid: () => t('notice.deskLookInvalid', 'Não foi possível mudar esta mesa (só a sua, e só com as opções da lista).'),
  music_invalid: () => t('notice.musicInvalid', 'Link do YouTube inválido.'),
  music_locked: () => t('notice.musicLocked', 'O DJ bloqueou a fila.'),
  mute_mic_sent: (d) => t('notice.muteMicSent', 'Você desligou o microfone de {{name}} para todos.', { name: d.name }),
  mute_cam_sent: (d) => t('notice.muteCamSent', 'Você desligou a câmera de {{name}} para todos.', { name: d.name }),
  mute_screen_sent: (d) => t('notice.muteScreenSent', 'Você parou o compartilhamento de tela de {{name}} para todos.', { name: d.name }),
  mute_far: (d) => t('notice.muteFar', 'Você não está mais conversando com {{name}}.', { name: d.name }),
  server_updating: () => t('notice.serverUpdating', 'O servidor será atualizado agora. A conexão volta em instantes.'),
};

class OfficeNet {
  private room: Room | null = null;
  private slug = '';
  private wanted = false;
  private retry = 0;
  private pingTimer: number | null = null;
  private retryTimer: number | null = null;
  private posBuf = new Map<string, [number, number, number]>();
  private posTimer: number | null = null;
  /** Looks das mesas com que o mapa visto foi montado (`deskLooksKey`). */
  private looks = '';
  /** Fora do escritório porque o computador foi dormir; entra de novo ao acordar. */
  private paused = false;
  /** Como a próxima entrada vai aparecer no painel do ADM. */
  private joinReason: 'open' | 'resume' | 'reconnect' = 'open';
  /** Já avisou o motivo da saída (não sobrescreve com "fechou o app"). */
  private byeSent = false;
  /** Último estado de inatividade informado pelo app desktop. */
  private idle: { idle: boolean; since: number } | null = null;
  private idleSentKey = '';
  private lastTick = 0;
  private tickTimer: number | null = null;
  private client: Client | null = null;
  /** Reconexão rápida em andamento (a conexão caiu sem aviso). `lenientUntil`: até quando insistir mesmo com "token inválido". */
  private resuming: { token: string; dropAt: number; lenientUntil?: number } | null = null;
  /** Último ping da conexão do escritório (ms). */
  wsRtt: number | null = null;

  /**
   * Guarda o mapa publicado e monta o mapa visto (com a cor e o setup que cada ocupante escolheu).
   * Sem `base`, só refaz o visto se algum look mudou. Devolve se o mapa visto mudou.
   */
  private setMaps(base: OfficeMap | null, desks: DeskInfo[]): boolean {
    const g = useGame.getState();
    const key = deskLooksKey(desks);
    const plan = base ?? g.baseMap;
    if (!plan || (!base && key === this.looks)) return false;
    this.looks = key;
    useGame.setState({ baseMap: plan, map: applyDeskLooks(plan, desks), mapRev: g.mapRev + 1 });
    return true;
  }

  private flushPos() {
    this.posTimer = null;
    if (!this.posBuf.size) return;
    const players = { ...useGame.getState().players };
    for (const [id, [x, y, di]] of this.posBuf) {
      const p = players[id];
      if (p) players[id] = { ...p, x, y, dir: DIRS[di] ?? p.dir };
    }
    this.posBuf.clear();
    useGame.setState({ players });
  }

  async connect(slug: string) {
    this.wanted = true;
    this.paused = false;
    this.joinReason = 'open';
    this.slug = slug;
    resetGame();
    useGame.setState({ phase: 'connecting' });
    this.startTick();
    await this.open();
  }

  /** Hora no relógio do servidor. */
  private serverNow() {
    return Date.now() + (useGame.getState().timeOffset || 0);
  }

  /**
   * O computador vai dormir (tampa fechada, suspensão, desligar): avisa o motivo e sai do
   * escritório na hora, para o avatar sumir e o painel parar de contar o tempo. Guarda o aviso
   * também neste computador: se a conexão cair antes de o aviso chegar, ele vai na próxima entrada.
   */
  suspend(reason: string, at?: number) {
    if (!this.wanted || this.paused) return;
    this.paused = true;
    this.resuming = null;
    useGame.setState({ link: 'ok' });
    const when = at ?? this.serverNow();
    saveSlept({ at: when, reason, slug: this.slug });
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    useGame.setState({ phase: 'paused' });
    const room = this.room;
    // estava reconectando: a call ainda estava de pé, então derruba agora
    if (!room) bus.emit('net:down');
    if (room) {
      this.send('bye', { reason, at: when });
      this.byeSent = true;
      this.stopPing();
      this.room = null;
      bus.emit('net:down');
      void room.leave(true);
    }
  }

  /** O computador acordou: entra de novo no escritório (na própria mesa). */
  resume() {
    if (!this.wanted || !this.paused) return;
    this.paused = false;
    this.lastTick = Date.now();
    this.joinReason = 'resume';
    this.retry = 0;
    useGame.setState({ phase: 'reconnecting' });
    void this.open();
  }

  /** App desktop: sem usar o computador há `idleSec` (inativo a partir de 5 min). */
  setIdle(idle: boolean, idleSec: number) {
    if (idle && this.idle?.idle) return;
    if (!idle && !this.idle?.idle) {
      this.idle = { idle: false, since: 0 };
      return;
    }
    this.idle = { idle, since: idle ? this.serverNow() - idleSec * 1000 : 0 };
    this.sendIdle();
  }

  private sendIdle() {
    if (!this.room || !this.idle) return;
    const key = `${this.room.sessionId}:${this.idle.idle}`;
    if (key === this.idleSentKey) return;
    this.idleSentKey = key;
    this.send('idle', this.idle.idle ? { idle: true, since: this.idle.since } : { idle: false });
  }

  /**
   * Navegador (e reserva do app): o relógio pulou muito entre duas batidas = o computador dormiu.
   * Sai e entra de novo, registrando a suspensão no instante da última batida.
   */
  private startTick() {
    if (this.tickTimer) return;
    this.lastTick = Date.now();
    this.tickTimer = window.setInterval(() => {
      const now = Date.now();
      const gap = now - this.lastTick;
      const lastServer = this.lastTick + (useGame.getState().timeOffset || 0);
      this.lastTick = now;
      if (gap < SLEEP_GAP_MS || !this.wanted || this.paused) return;
      this.suspend('sleep_detected', lastServer);
      window.setTimeout(() => this.resume(), 500);
    }, 5000);
  }

  private stopTick() {
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
  }

  private async open() {
    if (!this.wanted || this.paused) return;
    const g = useGame.getState();
    try {
      const enter = await api.post(`/api/offices/${this.slug}/enter`);
      useGame.setState({ office: enter.office, canAdmin: enter.canAdmin, livekitUrl: enter.livekitUrl });
      this.setMaps(enter.map, enter.desks ?? g.desks);
      const client = new Client(`${location.protocol}//${location.host}/rt`);
      this.client = client;
      const slept = loadSlept(this.slug);
      const room = await client.joinOrCreate('office', { officeId: enter.office.id, ticket: enter.ticket, reason: this.joinReason, client: clientKind(), ...(slept ? { slept: { at: slept.at, reason: slept.reason } } : {}) });
      if (!this.wanted || this.paused) {
        void room.leave(true);
        return;
      }
      if (slept) saveSlept(null);
      this.room = room;
      this.retry = 0;
      this.byeSent = false;
      this.idleSentKey = '';
      this.bind(room);
      this.sendIdle();
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403 || e.status === 404)) {
        this.wanted = false;
        useGame.setState({ phase: 'error', error: e.message, errorCode: e.code });
        return;
      }
      this.scheduleRetry(errMsg(e));
    }
  }

  private scheduleRetry(_reason: string) {
    if (!this.wanted || this.paused) return;
    if (this.joinReason === 'open') this.joinReason = 'reconnect';
    this.retry++;
    useGame.setState({ phase: 'reconnecting' });
    this.retryTimer = window.setTimeout(() => void this.open(), Math.min(15000, 1000 * 2 ** Math.min(this.retry, 4)));
  }

  private bind(room: Room) {
    const set = useGame.setState;
    const get = useGame.getState;
    /** A entrada terminou (chegou o "init"): só então existe uma sessão para retomar se cair. */
    let established = false;
    /** Vigia da conexão: quando chegou a última resposta do servidor e quantos pings estão sem resposta. */
    let lastPong = Date.now();
    let unanswered = 0;

    room.onMessage('init', (d) => {
      established = true;
      this.posBuf.clear();
      const resumed = Boolean(d.resumed);
      const players: Record<string, PlayerState> = {};
      for (const p of d.players as PlayerState[]) players[p.id] = p;
      const recordings: Record<string, string> = {};
      for (const r of d.recordings) recordings[r.areaId] = r.meetingId;
      const doors: Record<string, true> = {};
      for (const id of (d.doors ?? []) as string[]) doors[id] = true;
      set({ phase: 'online', link: 'ok', meId: d.me, players, desks: d.desks, music: d.music, recordings, doors, deskItems: d.myDeskItems ?? [], timeOffset: d.now - Date.now() });
      if (this.setMaps(null, d.desks)) bus.emit('map');
      bus.emit('players:reset');
      void this.loadHistory();
      // voltou de uma queda rápida: nada de repetir os avisos da entrada
      if (resumed) return;
      const unseen = (d.myDeskItems ?? []).filter((i: DeskItem) => !i.seen).length;
      if (unseen) toast(t('desk.unseen', 'Você tem {{n}} recado(s) novo(s) na sua mesa.', { n: unseen }), 'info', { label: t('desk.open', 'Ver'), run: () => useGame.setState({ modal: { kind: 'myDesk' } }) }, 9000);
    });
    room.onMessage('pong', (d) => {
      lastPong = Date.now();
      unanswered = 0;
      const rtt = Date.now() - d.t;
      this.wsRtt = rtt;
      set({ timeOffset: d.now + rtt / 2 - Date.now() });
    });
    room.onMessage('join', (p: PlayerState) => {
      const known = Boolean(get().players[p.id]);
      set({ players: { ...get().players, [p.id]: p } });
      bus.emit('player:join', p);
      if (!known && p.id !== get().meId) bus.emit('sound', 'officeJoin');
    });
    room.onMessage('leave', (d) => {
      const players = { ...get().players };
      const known = Boolean(players[d.id]);
      delete players[d.id];
      set({ players, ...(get().following === d.id ? { following: null } : {}) });
      bus.emit('player:leave', d.id);
      if (known && d.id !== get().meId) bus.emit('sound', 'officeLeave');
    });
    room.onMessage('moves', (list: [string, number, number, number][]) => {
      // a cena anda na hora; o estado do React (painéis, mini-mapa, áudio) só a cada 200 ms,
      // para não re-renderizar a interface 20 vezes por segundo enquanto alguém anda
      for (const [id, x, y, di] of list) this.posBuf.set(id, [x, y, di]);
      if (!this.posTimer) this.posTimer = window.setTimeout(() => this.flushPos(), 200);
      bus.emit('moves', list);
    });
    room.onMessage('tp', (d) => {
      this.posBuf.delete(d.id);
      const p = get().players[d.id];
      if (p) set({ players: { ...get().players, [d.id]: { ...p, x: d.x, y: d.y } } });
      bus.emit('tp', d);
    });
    room.onMessage('correct', (d) => {
      this.posBuf.delete(get().meId);
      const p = get().players[get().meId];
      if (p) set({ players: { ...get().players, [p.id]: { ...p, x: d.x, y: d.y } } });
      bus.emit('correct', d);
    });
    room.onMessage('update', (d) => {
      const p = get().players[d.id];
      if (!p) return;
      set({ players: { ...get().players, [d.id]: { ...p, ...d.patch } } });
      bus.emit('player:update', { id: d.id, patch: d.patch });
      // mão levantada (ou baixada): toca para quem está na conversa com a pessoa, e para ela mesma
      if (typeof d.patch.hand === 'boolean' && d.patch.hand !== p.hand && inConversation(d.id)) bus.emit('sound', d.patch.hand ? 'hand' : 'handDown');
    });
    room.onMessage('av', (v: AvView) => {
      const before = new Set(get().av.peers.map((x) => x.id));
      const now = new Set(v.peers.map((x) => x.id));
      set({ av: v });
      bus.emit('av', v);
      // alguém entrou na sua conversa (ou você chegou numa) / alguém saiu
      if (v.peers.some((x) => !before.has(x.id))) bus.emit('sound', 'join');
      else if ([...before].some((id) => !now.has(id))) bus.emit('sound', 'leave');
    });
    room.onMessage('desks', (desks: DeskInfo[]) => {
      set({ desks });
      // alguém trocou a cor ou o setup da mesa (ou deixou o posto): a mesa muda para todos
      if (this.setMaps(null, desks)) bus.emit('map');
      bus.emit('desks', desks);
    });
    room.onMessage('deskitem', (item: DeskItem) => {
      set({ deskItems: [item, ...get().deskItems] });
      bus.emit('sound', 'deskItem');
      toast(item.kind === 'gift' ? t('desk.gotGift', '{{name}} deixou um presente na sua mesa {{emoji}}', { name: item.authorName, emoji: item.emoji ?? '🎁' }) : t('desk.gotNote', '{{name}} deixou um recado na sua mesa.', { name: item.authorName }), 'info', {
        label: t('desk.open', 'Ver'),
        run: () => useGame.setState({ modal: { kind: 'myDesk' } }),
      });
    });
    room.onMessage('deskitems', (items: DeskItem[]) => set({ deskItems: items }));
    room.onMessage('chat', (m: ChatMessage) => {
      const g = get();
      const visible = g.panel === 'chat';
      set({ chat: [...g.chat.slice(-300), m], unread: visible || m.fromId === g.meId ? g.unread : g.unread + 1 });
      const me = g.players[g.meId];
      if (m.fromId !== g.meId && me?.status !== 'DND') bus.emit('sound', m.scope === 'dm' ? 'msgDm' : m.scope === 'near' ? 'msgNear' : 'msgAll');
      if (m.fromId !== g.meId && m.scope === 'dm' && me?.status !== 'DND') {
        if (!visible) toast(`${m.fromName}: ${m.text.slice(0, 80)}`, 'info', { label: t('chat.reply', 'Responder'), run: () => useGame.setState({ panel: 'chat', chatTab: 'dm', dmWith: m.fromId, unread: 0 }) });
        if (document.hidden) notify(m.fromName, m.text);
      }
    });
    room.onMessage('emote', (d) => {
      bus.emit('emote', d);
      if (inConversation(String(d.id))) bus.emit('sound', 'emote');
    });
    room.onMessage('door', (d: { id: string; open: boolean }) => {
      const doors = { ...get().doors };
      if (d.open) doors[d.id] = true;
      else delete doors[d.id];
      set({ doors });
      bus.emit('doors', d);
      // porta abrindo ou fechando perto de você
      const g = get();
      const me = g.players[g.meId];
      const door = g.map?.objects.find((o) => o.id === d.id);
      if (me && door && g.map && doorDistance(g.map, door, me.x, me.y) <= DOOR_SOUND_TILES) bus.emit('sound', 'door');
    });
    room.onMessage('wave', (d) => {
      const me = get().players[get().meId];
      if (me?.status === 'DND') return;
      bus.emit('sound', 'wave');
      receiveWave(String(d.from), String(d.name ?? ''), notify);
    });
    room.onMessage('av:muted', (d) => {
      bus.emit('av:muted', d);
      bus.emit('sound', 'muted');
    });
    room.onMessage('lead', (d) => {
      bus.emit('sound', 'lead');
      toast(t('lead.ask', '{{name}} pediu para você segui-lo(a).', { name: d.name }), 'info', { label: t('lead.follow', 'Seguir'), run: () => useGame.setState({ following: d.from }) }, 10000);
    });
    room.onMessage('notice', (d) => {
      // espera de 30 s entre acenos para a mesma pessoa: conta a partir do que o servidor diz
      if (d.code === 'wave_sent' && d.to) markWaveSent(String(d.to), Date.now());
      if (d.code === 'wave_wait' && d.to && Number.isFinite(d.seconds)) markWaveSent(String(d.to), Date.now() - (WAVE_COOLDOWN_MS - d.seconds * 1000));
      const f = NOTICES[d.code];
      if (f) toast(f(d), d.code.endsWith('_sent') ? 'ok' : 'info');
    });
    room.onMessage('rec', (d) => {
      const recordings = { ...get().recordings };
      if (d.active) recordings[d.areaId] = d.meetingId;
      else delete recordings[d.areaId];
      set({ recordings });
      const me = get().players[get().meId];
      if (me?.areaId === d.areaId) {
        bus.emit('sound', d.active ? 'rec' : 'recStop');
        toast(d.active ? t('rec.started', '🔴 O áudio desta sala está sendo gravado para as notas de reunião.') : t('rec.stopped', 'A gravação terminou. As notas serão enviadas à administração.'), 'info', undefined, 7000);
      }
    });
    room.onMessage('music', (music) => {
      set({ music });
      bus.emit('music', music);
    });
    room.onMessage('map', (d) => {
      this.posBuf.clear();
      const players: Record<string, PlayerState> = {};
      for (const p of d.players as PlayerState[]) players[p.id] = p;
      set({ players });
      this.setMaps(d.map, get().desks);
      bus.emit('map');
      bus.emit('players:reset');
    });
    room.onMessage('map:patch', (d: { add: MapObject[]; remove: string[] }) => {
      const base = get().baseMap;
      if (!base) return;
      const objects = base.objects.filter((o) => !d.remove.includes(o.id)).concat(d.add);
      this.setMaps({ ...base, objects }, get().desks);
      bus.emit('map');
    });
    room.onMessage('office', (d) => {
      const o = get().office;
      if (o) set({ office: { ...o, name: d.name, settings: d.settings } });
    });
    room.onMessage('wb:scene', (d) => bus.emit('wb:scene', d));
    room.onMessage('wb:update', (d) => bus.emit('wb:update', d));
    room.onMessage('wb:file', (d) => bus.emit('wb:file', d));
    room.onMessage('forceUpdate', (d) => {
      set({ forceUpdateAt: Date.now() + d.seconds * 1000 });
      bus.emit('sound', 'update');
    });
    room.onMessage('kick', (d) => {
      this.wanted = false;
      set({ phase: 'kicked', kickReason: d.reason });
    });
    room.onMessage('*', () => {});

    room.onLeave((code) => {
      if (this.room !== room) return;
      this.stopPing();
      this.room = null;
      // queda sem aviso: tenta voltar para a mesma sessão, sem desmontar o escritório nem sair da call.
      // Se caiu antes de terminar de entrar (computador lento, servidor reiniciando), não há sessão
      // para retomar: entra de novo direto, em vez de gastar ~30 s tentando retomar.
      if (established && this.wanted && !this.paused && code !== 4000 && room.reconnectionToken) {
        this.resuming = { token: room.reconnectionToken, dropAt: Date.now() };
        useGame.setState({ link: 'weak' });
        void this.resumeLink();
        return;
      }
      bus.emit('net:down');
      if (this.wanted) this.scheduleRetry('queda');
    });
    room.onError((code, message) => console.warn('[rede] erro', code, message));

    /**
     * Vigia da conexão do escritório. Quando a internet some no meio do caminho (Wi-Fi, operadora), o
     * sistema pode levar mais de um minuto para perceber que a conexão morreu — no registro de quedas
     * isso aparecia como 40 a 100 s — e, nesse meio tempo, o servidor já tinha desistido da pessoa e a
     * tirado da call. Sem resposta a 3 pings seguidos (15 s), o app dá a conexão por caída na hora e
     * já tenta voltar para a mesma sessão, dentro da espera do servidor.
     */
    const heartbeat = () => {
      if (this.room !== room) return;
      if (established && unanswered >= PING_MISSES && Date.now() - lastPong >= PING_MS * PING_MISSES) {
        this.dropStale(room);
        return;
      }
      unanswered++;
      this.send('ping', { t: Date.now() });
    };
    this.pingTimer = window.setInterval(heartbeat, PING_MS);
    this.send('ping', { t: Date.now() });
  }

  /** A conexão parou de responder (veja o vigia em `bind`): larga ela e volta para a mesma sessão. */
  private dropStale(room: Room) {
    if (this.room !== room) return;
    const token = room.reconnectionToken;
    this.stopPing();
    this.room = null;
    // a conexão velha pode ainda entregar mensagens atrasadas: nada dela vale mais
    try {
      room.removeAllListeners();
      room.connection.close();
    } catch {}
    if (this.wanted && !this.paused && token) {
      // o servidor ainda pode não ter percebido a queda (ele leva até ~20 s): até lá a sessão não
      // está liberada para retomar e responde "token inválido"; insiste em vez de desistir
      this.resuming = { token, dropAt: Date.now(), lenientUntil: Date.now() + 25_000 };
      useGame.setState({ link: 'weak' });
      void this.resumeLink();
      return;
    }
    bus.emit('net:down');
    if (this.wanted) this.scheduleRetry('queda');
  }

  /**
   * Reconexão rápida: o servidor segura a pessoa por 45 s depois de uma queda. Tenta voltar à
   * mesma sessão várias vezes nesse prazo; se não der, entra de novo do jeito normal.
   */
  private async resumeLink() {
    const r = this.resuming;
    if (!r) return;
    const delays = [250, 750, 1500, 2500, 3500, 4500, 5000, 5000, 5000, 5000, 5000, 5000];
    let lastError = '';
    let attempts = 0;
    for (const wait of delays) {
      await new Promise((res) => setTimeout(res, wait));
      if (this.resuming !== r || !this.wanted || this.paused) return;
      if (Date.now() - r.dropAt > RESUME_WINDOW_MS) break;
      // sem internet no computador: nem tenta, espera a próxima
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        lastError = 'sem internet';
        continue;
      }
      attempts++;
      try {
        const client = this.client ?? new Client(`${location.protocol}//${location.host}/rt`);
        const room = await client.reconnect(r.token);
        if (this.resuming !== r || !this.wanted || this.paused) {
          void room.leave(true);
          return;
        }
        this.resuming = null;
        this.room = room;
        this.retry = 0;
        this.byeSent = false;
        this.bind(room);
        this.sendIdle();
        return;
      } catch (e) {
        lastError = errMsg(e);
        // o servidor não guarda mais esta sessão (reiniciou ou já desistiu): entra de novo na hora
        if (/invalid or expired|inválid|expirad/i.test(lastError) && Date.now() > (r.lenientUntil ?? 0)) break;
      }
    }
    if (this.resuming !== r) return;
    // o computador dormiu no meio da reconexão (o relógio do app ficou parado): não é queda de
    // internet, é suspensão. Sai e entra de novo contando isso, em vez de registrar "perdeu a conexão".
    if (Date.now() - this.lastTick >= SLEEP_GAP_MS && this.wanted && !this.paused) {
      const lastServer = this.lastTick + (useGame.getState().timeOffset || 0);
      this.lastTick = Date.now();
      this.suspend('sleep_detected', lastServer);
      window.setTimeout(() => this.resume(), 500);
      return;
    }
    this.resuming = null;
    telemetry.event('ws_weak', { durationMs: Date.now() - r.dropAt, reason: `A reconexão rápida não deu certo (${attempts} tentativa(s)${lastError ? `: ${lastError}` : ''}); entrando de novo`, detail: { attempts } });
    useGame.setState({ link: 'ok' });
    bus.emit('net:down');
    if (this.wanted && !this.paused) {
      this.joinReason = 'reconnect';
      this.scheduleRetry('queda');
    }
  }

  private async loadHistory() {
    const office = useGame.getState().office;
    if (!office) return;
    try {
      const chat = await api.get<ChatMessage[]>(`/api/offices/${office.id}/chat`);
      useGame.setState({ chat });
    } catch {}
  }

  private stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  /** Saiu do escritório (botão Sair, outra página, fechou a aba ou o app). */
  disconnect(reason: 'left' | 'closed' = 'left') {
    this.wanted = false;
    this.paused = false;
    this.resuming = null;
    this.stopPing();
    this.stopTick();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.room && !this.byeSent) this.send('bye', { reason });
    this.byeSent = true;
    void this.room?.leave(true);
    this.room = null;
    resetGame();
  }

  get online() {
    return Boolean(this.room);
  }

  /** Reconectando depois de uma queda rápida (a pessoa continua no escritório). */
  get weak() {
    return Boolean(this.resuming);
  }

  send(type: string, data: unknown = {}) {
    try {
      this.room?.send(type, data);
    } catch {}
  }

  /** Muda o status. "Ausente" é só manual: escolher qualquer outro status tira o Ausente. */
  setStatus(status: TrackedStatus) {
    if (status === 'AWAY') this.send('away', { away: true });
    else this.send('status', { status });
    desktop?.setStatus(status);
  }

  /** Acena para alguém (no máximo um aceno a cada 30 s para a mesma pessoa). */
  wave(to: string) {
    sendWave((type, data) => this.send(type, data), to);
  }

  gotoPlayer(id: string) {
    const p = useGame.getState().players[id];
    if (p) this.send('teleport', { x: p.x, y: p.y + 1 });
  }
}

/** Prazo para voltar à mesma sessão (o servidor espera 30 s; a margem cobre o atraso da rede). */
/** Porta abrindo ou fechando a até quantos blocos de você toca o som de porta. */
const DOOR_SOUND_TILES = 4;

/** A pessoa é você ou está na conversa com você agora (perto, na mesma sala ou no palco). */
function inConversation(id: string): boolean {
  const g = useGame.getState();
  return id === g.meId || g.av.peers.some((p) => p.id === id) || g.av.spotlight.includes(id);
}

const RESUME_WINDOW_MS = 40_000;
/** Ping da conexão do escritório e quantos sem resposta para dar a conexão por caída. */
const PING_MS = 5000;
const PING_MISSES = 3;

/** Relógio parado por mais que isto entre duas batidas de 5 s = o computador dormiu. */
const SLEEP_GAP_MS = 90_000;
const SLEPT_KEY = 'oi.slept';

function clientKind(): string {
  if (!desktop) return 'web';
  return desktop.platform === 'darwin' ? 'mac' : desktop.platform === 'win32' ? 'win' : 'linux';
}

function saveSlept(v: { at: number; reason: string; slug: string } | null) {
  try {
    if (v) localStorage.setItem(SLEPT_KEY, JSON.stringify(v));
    else localStorage.removeItem(SLEPT_KEY);
  } catch {}
}

function loadSlept(slug: string): { at: number; reason: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(SLEPT_KEY) ?? 'null');
    if (!v || v.slug !== slug || !Number.isFinite(v.at) || Date.now() - v.at > 24 * 3600_000) return null;
    return { at: v.at, reason: String(v.reason) };
  } catch {
    return null;
  }
}

function notify(title: string, body: string) {
  try {
    if (desktop) desktop.notify(title, body);
    else if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, icon: '/favicon.svg' });
  } catch {}
}

export const net = new OfficeNet();

// fechou a aba ou o app: avisa o motivo antes de a conexão cair
window.addEventListener('pagehide', () => {
  if (net.online) net.disconnect('closed');
});

bus.on('notice', (code: string) => {
  const f = NOTICES[code];
  if (f) toast(f({}), 'info');
});
