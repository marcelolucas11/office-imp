// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DESK_SETUPS, areaCenter, deskSeat, deskZone, buildCollision, mapDesks, objColor, objSetup, objectColors, type AvView, type MapArea, type OfficeMap } from '@office-imp/shared';
import { config } from '../src/config';
import { totpCode } from '../src/lib/crypto';
import { setMailTestMode, testOutbox } from '../src/lib/mailer';
import { hub } from '../src/realtime/hub';
import { RECONNECT } from '../src/realtime/office-room';
import { health, recordBoot } from '../src/services/telemetry';
import { recorder } from '../src/services/meetings';
import { transcriber } from '../src/services/transcribe';
import { resetLoginLimiter } from '../src/routes/auth';
import { Http, Rt, sleep, startTestServer, type TestServer } from './helpers';

let srv: TestServer;
const owner = { http: null as unknown as Http, totp: '' };
const admin = { http: null as unknown as Http, totp: '', id: '' };
const ana = { http: null as unknown as Http, id: '' };
const bia = { http: null as unknown as Http, id: '' };
let officeId = '';
let slug = '';
let map: OfficeMap;
let meetingArea: MapArea;
let employeeInvite = '';

beforeAll(async () => {
  srv = await startTestServer();
  setMailTestMode(true);
});
afterAll(async () => {
  await srv.close();
});

describe('configuração inicial e contas', () => {
  it('cria os dois Donos uma única vez', async () => {
    const h = new Http(srv.url);
    expect((await h.get('/api/version')).json.needsSetup).toBe(true);
    const owners = [
      { username: 'marcelo', displayName: 'Marcelo', password: 'senha-forte-1' },
      { username: 'socio', displayName: 'Sócio', password: 'senha-forte-2' },
    ];
    expect((await h.post('/api/setup', { token: 'errado', owners })).status).toBe(403);
    expect((await h.post('/api/setup', { token: 'token-de-teste', owners })).status).toBe(200);
    expect((await new Http(srv.url).post('/api/setup', { token: 'token-de-teste', owners })).status).toBe(409);
    expect((await h.get('/api/version')).json.needsSetup).toBe(false);
  });

  it('Dono fica restrito até configurar o 2FA; depois o login exige o código', async () => {
    const h = new Http(srv.url);
    expect((await h.post('/api/auth/login', { username: 'marcelo', password: 'senha-forte-1' })).status).toBe(200);
    const me = (await h.get('/api/auth/me')).json;
    expect(me.role).toBe('OWNER');
    expect(me.mustSetupTotp).toBe(true);
    expect((await h.get('/api/offices')).status).toBe(403);
    const begin = (await h.post('/api/auth/totp/begin')).json;
    expect((await h.post('/api/auth/totp/enable', { code: '000000' })).status).toBe(400);
    const enabled = await h.post('/api/auth/totp/enable', { code: totpCode(begin.secret) });
    expect(enabled.json.recoveryCodes).toHaveLength(10);
    expect((await h.get('/api/offices')).status).toBe(200);

    const h2 = new Http(srv.url);
    expect((await h2.post('/api/auth/login', { username: 'marcelo', password: 'senha-forte-1' })).json.needTotp).toBe(true);
    expect((await h2.post('/api/auth/login', { username: 'marcelo', password: 'senha-forte-1', code: '123456' })).status).toBe(401);
    // código de recuperação funciona uma única vez
    const rc = enabled.json.recoveryCodes[0];
    expect((await h2.post('/api/auth/login', { username: 'marcelo', password: 'senha-forte-1', code: rc })).status).toBe(200);
    expect((await new Http(srv.url).post('/api/auth/login', { username: 'marcelo', password: 'senha-forte-1', code: rc })).status).toBe(401);
    owner.http = h;
    owner.totp = begin.secret;
  });

  it('limita tentativas de login (5 falhas em 15 min)', async () => {
    const h = new Http(srv.url);
    for (let i = 0; i < 5; i++) expect((await h.post('/api/auth/login', { username: 'socio', password: 'errada' })).status).toBe(401);
    expect((await h.post('/api/auth/login', { username: 'socio', password: 'senha-forte-2' })).status).toBe(429);
    resetLoginLimiter();
  });

  it('Dono cria escritório pelo assistente', async () => {
    const input = { name: 'Impera Services', size: 'small', partners: 2, partnersShareRoom: true };
    const preview = await owner.http.post('/api/offices/preview', input);
    expect(preview.status).toBe(200);
    expect(preview.json.desks).toBe(14);
    const created = await owner.http.post('/api/offices', input);
    expect(created.status).toBe(200);
    officeId = created.json.id;
    slug = created.json.slug;
    expect(slug).toBe('impera-services');
    const list = (await owner.http.get('/api/offices')).json;
    expect(list[0].deskCapacity).toBe(14);
  });

  it('hierarquia: Dono cria Admin; Admin só cria Funcionário nos escritórios dele', async () => {
    expect((await owner.http.post('/api/users', { username: 'gestora', displayName: 'Gestora', password: 'temporaria-1', role: 'ADMIN', officeIds: [officeId] })).status).toBe(200);
    const h = new Http(srv.url);
    const res = await h.login('gestora', 'temporaria-1');
    admin.http = h;
    admin.totp = res.totpSecret!;
    admin.id = (await h.get('/api/auth/me')).json.id;

    expect((await h.post('/api/users', { username: 'outroadmin', displayName: 'X', password: 'temporaria-1', role: 'ADMIN', officeIds: [officeId] })).status).toBe(403);
    expect((await h.post('/api/users', { username: 'solto', displayName: 'X', password: 'temporaria-1', role: 'EMPLOYEE', officeIds: ['outro-escritorio'] })).status).toBe(403);
    const a = await h.post('/api/users', { username: 'ana', displayName: 'Ana', password: 'temporaria-1', role: 'EMPLOYEE', officeIds: [officeId] });
    const b = await h.post('/api/users', { username: 'bia', displayName: 'Bia', password: 'temporaria-1', role: 'EMPLOYEE', officeIds: [officeId] });
    expect(a.status).toBe(200);
    ana.id = a.json.id;
    bia.id = b.json.id;
    expect((await h.post('/api/users', { username: 'ana', displayName: 'Ana 2', password: 'temporaria-1', role: 'EMPLOYEE', officeIds: [officeId] })).status).toBe(409);
    // Admin não gerencia o Dono nem exclui escritório
    const users = (await h.get('/api/users')).json;
    expect(users.find((u: any) => u.username === 'marcelo')).toBeUndefined();
    expect((await h.del(`/api/offices/${officeId}`)).status).toBe(403);
    expect((await h.post('/api/admin/update/server')).status).toBe(403);
  });

  it('funcionário troca a senha no primeiro login e não acessa nada de admin', async () => {
    const h = new Http(srv.url);
    await h.post('/api/auth/login', { username: 'ana', password: 'temporaria-1' });
    expect((await h.get('/api/auth/me')).json.mustChangePassword).toBe(true);
    expect((await h.get('/api/offices')).status).toBe(403);
    expect((await h.post('/api/auth/change-password', { current: 'temporaria-1', next: 'minha-senha-nova' })).status).toBe(200);
    const me = (await h.get('/api/auth/me')).json;
    expect(me.mustChangePassword).toBe(false);
    expect(me.mustSetupTotp).toBe(false);
    expect(me.monitoringAccepted).toBe(false);
    expect((await h.post('/api/auth/accept-monitoring')).status).toBe(200);
    expect((await h.get('/api/auth/me')).json.monitoringAccepted).toBe(true);
    for (const p of ['/api/users', `/api/offices/${officeId}/analytics`, `/api/offices/${officeId}/invites`, '/api/audit', '/api/admin/settings', `/api/offices/${officeId}/meetings`]) {
      expect((await h.get(p)).status, p).toBe(403);
    }
    expect((await h.post('/api/offices', { name: 'Meu', size: 'small', partners: 0, partnersShareRoom: true })).status).toBe(403);
    ana.http = h;
    const hb = new Http(srv.url);
    await hb.login('bia', 'temporaria-1');
    bia.http = hb;
  });
});

describe('convites', () => {
  it('funcionário só entra depois de abrir o link de convite', async () => {
    const denied = await ana.http.post(`/api/offices/${slug}/enter`);
    expect(denied.status).toBe(403);
    expect(denied.json.error).toBe('invite_required');
    const inv = await admin.http.post(`/api/offices/${officeId}/invites`, { kind: 'EMPLOYEE' });
    expect(inv.status).toBe(200);
    employeeInvite = inv.json.token;
    expect(inv.json.url).toContain('/convite/');
    const info = await new Http(srv.url).get(`/api/invites/${employeeInvite}`);
    expect(info.json).toMatchObject({ kind: 'EMPLOYEE', state: 'active', office: { slug } });
    expect((await ana.http.post(`/api/invites/${employeeInvite}/accept`)).json.slug).toBe(slug);
    expect((await bia.http.post(`/api/invites/${employeeInvite}/accept`)).status).toBe(200);
    const ok = await ana.http.post(`/api/offices/${slug}/enter`);
    expect(ok.status).toBe(200);
    map = ok.json.map;
    meetingArea = map.areas.find((a) => a.meeting && !a.partners)!;
    expect(ok.json.ticket).toBeTruthy();
    // o banco guarda só o hash do token
    const list = (await admin.http.get(`/api/offices/${officeId}/invites`)).json;
    expect(JSON.stringify(list)).not.toContain(employeeInvite);
    expect(list[0].uses).toBe(2);
  });

  it('convidado entra só com o nome; link expirado, esgotado ou revogado não funciona', async () => {
    const past = await admin.http.post(`/api/offices/${officeId}/invites`, { kind: 'GUEST', expiresAt: Date.now() - 1000 });
    expect(past.status).toBe(400);
    const one = (await admin.http.post(`/api/offices/${officeId}/invites`, { kind: 'GUEST', maxUses: 1, label: 'Cliente X' })).json;
    const g1 = new Http(srv.url);
    expect((await g1.post(`/api/invites/${one.token}/guest`, { displayName: 'Visitante' })).status).toBe(400); // sem aceitar o aviso
    expect((await g1.post(`/api/invites/${one.token}/guest`, { displayName: 'Visitante', acceptNotice: true })).status).toBe(200);
    expect((await g1.get('/api/auth/me')).json).toMatchObject({ kind: 'guest', role: 'GUEST', name: 'Visitante' });
    expect((await g1.post(`/api/offices/${slug}/enter`)).status).toBe(200);
    expect((await g1.get('/api/users')).status).toBe(403);
    expect((await new Http(srv.url).post(`/api/invites/${one.token}/guest`, { displayName: 'Outro', acceptNotice: true })).status).toBe(403);

    // convidado online é derrubado na hora quando o link é revogado
    const rt = await Rt.join(srv.url, g1, slug);
    expect((await admin.http.post(`/api/offices/${officeId}/invites/${one.id}/revoke`)).status).toBe(200);
    expect((await rt.next('kick')).reason).toBe('invite_revoked');
    expect((await g1.get('/api/auth/me')).status).toBe(401);

    // link com prazo: expira sozinho
    const short = (await admin.http.post(`/api/offices/${officeId}/invites`, { kind: 'GUEST', expiresAt: Date.now() + 700 })).json;
    const g2 = new Http(srv.url);
    expect((await g2.post(`/api/invites/${short.token}/guest`, { displayName: 'Rápido', acceptNotice: true })).status).toBe(200);
    await sleep(900);
    expect((await g2.get('/api/auth/me')).status).toBe(401);
    expect((await new Http(srv.url).get(`/api/invites/${short.token}`)).json.state).toBe('expired');
  });
});

describe('tempo real', () => {
  let a: Rt;
  let b: Rt;
  const openSpot = () => {
    const g = map.meta!.gen!;
    return { x: 6, y: g.corridorY + 1 };
  };

  it('dois funcionários entram e se veem', async () => {
    a = await Rt.join(srv.url, ana.http, slug);
    b = await Rt.join(srv.url, bia.http, slug);
    const joined = await a.next('join');
    expect(joined.name).toBe('Bia');
    expect(hub.onlineCount(officeId)).toBe(2);
  });

  it('avatar: aceita o formato antigo e o novo, repassa normalizado e grava', async () => {
    // formato antigo (antes do visual v2): `accessory` vira `accessories`
    a.send('avatar', { skin: 2, hair: 3, hairColor: 1, shirt: 4, pants: 2, accessory: 2 });
    const old = await b.next('update', (d) => d.id === ana.id && d.patch.avatar);
    expect(old.patch.avatar).toEqual({ skin: 2, hair: 3, hairColor: 1, shirt: 4, pants: 2, accessories: [2] });
    // formato novo, com combinação impossível (chapéu + fones) e índice fora da lista
    const neu = { skin: 15, hair: 14, hairColor: 15, shirt: 15, pants: 15, accessories: [7, 3, 11, 9], beard: 4, top: 3, pattern: 3, bottom: 2, shoes: 3, shoeColor: 15, accColor: 1, extra: 'x', bottomColor: 99 };
    a.send('avatar', { ...neu, top: 99 });
    const got = await b.next('update', (d) => d.id === ana.id && d.patch.avatar?.skin === 15);
    expect(got.patch.avatar).toEqual({ skin: 15, hair: 14, hairColor: 15, shirt: 15, pants: 15, accessories: [7, 9, 11], beard: 4, pattern: 3, bottom: 2, shoes: 3, shoeColor: 15, accColor: 1 });
    await sleep(100);
    expect((await ana.http.get('/api/auth/me')).json.avatar).toEqual(got.patch.avatar);
  });

  it('servidor valida o movimento: passo livre aceito, parede e salto recusados', async () => {
    const spot = openSpot();
    a.send('teleport', spot);
    const tp = await a.next('tp', (d) => d.id === ana.id);
    expect(tp).toMatchObject(spot);
    // cada passo leva a "época" de movimento (muda a cada correção ou teleporte)
    let e = tp.e;
    a.send('step', { x: spot.x + 1, y: spot.y, e });
    const moves = await b.next('moves', (d) => d.some((m: any) => m[0] === ana.id));
    expect(moves.find((m: any) => m[0] === ana.id).slice(1, 3)).toEqual([spot.x + 1, spot.y]);
    // salto de 5 tiles
    a.send('step', { x: spot.x + 6, y: spot.y, e });
    const c1 = await a.next('correct');
    expect(c1).toMatchObject({ x: spot.x + 1, y: spot.y });
    expect(c1.e).toBe(e + 1);
    // passos já em trânsito, da época antiga, são ignorados (sem nova correção em cascata)
    a.send('step', { x: spot.x + 2, y: spot.y, e });
    await sleep(120);
    e = c1.e;
    // parede: sobe até a parede do corredor
    a.send('step', { x: spot.x + 1, y: spot.y - 1, e });
    await sleep(150);
    a.send('step', { x: spot.x + 1, y: spot.y - 2, e });
    const wallIsThere = map.layers.walls[(spot.y - 2) * map.width + spot.x + 1] !== 0;
    if (wallIsThere) expect(await a.next('correct')).toMatchObject({ x: spot.x + 1, y: spot.y - 1 });
  });

  it('proximidade conecta de perto e desconecta de longe', async () => {
    const spot = openSpot();
    a.clear();
    b.clear();
    a.send('teleport', spot);
    b.send('teleport', { x: spot.x + 2, y: spot.y });
    // raio de fábrica: 2 blocos
    const av = await a.next<AvView>('av', (d) => d.peers.length === 1);
    expect(av.room).toBe('open');
    expect(av.peers[0].id).toBe(bia.id);
    b.send('teleport', { x: spot.x + 3, y: spot.y });
    const out = await a.next<AvView>('av', (d) => d.peers.length === 0);
    expect(out.peers).toEqual([]);
    b.send('teleport', { x: spot.x + 2, y: spot.y });
    await a.next('av', (d) => d.peers.length === 1);
  });

  it('raio de proximidade: só a administração muda, e vale para todos', async () => {
    const spot = openSpot();
    // funcionária não consegue mudar o raio
    b.send('distance', { value: 6 });
    await sleep(150);
    a.clear();
    b.send('teleport', { x: spot.x + 5, y: spot.y });
    expect((await a.next<AvView>('av', (d) => d.peers.length === 0)).peers).toEqual([]);
    // o Admin/Dono aumenta pelas configurações do escritório
    const res = await owner.http.patch(`/api/offices/${officeId}`, { settings: { interactionDistance: 6 } });
    expect(res.status).toBe(200);
    await a.next('av', (d) => d.peers.length === 1);
    expect((await owner.http.patch(`/api/offices/${officeId}`, { settings: { interactionDistance: 2 } })).status).toBe(200);
    await a.next('av', (d) => d.peers.length === 0);
    b.send('teleport', { x: spot.x + 2, y: spot.y });
    await a.next('av', (d) => d.peers.length === 1);
  });

  it('sons de aviso: a administração escolhe por escritório e chega na hora para quem está nele', async () => {
    // de fábrica: mão levantada toca, gente passando não
    const before = (await owner.http.get(`/api/offices/${officeId}/admin`)).json.settings.sounds;
    expect(before.events.hand).toMatchObject({ on: true });
    expect(before.events.join.on).toBe(false);
    // volume geral: o nível de antes é 25% (dá para subir até 4×)
    expect(before).toMatchObject({ v: 2, master: 25 });
    // funcionária não muda
    expect((await ana.http.patch(`/api/offices/${officeId}`, { settings: { sounds: { master: 10 } } })).status).toBe(403);
    // som que não existe e volume fora da faixa são recusados
    expect((await owner.http.patch(`/api/offices/${officeId}`, { settings: { sounds: { events: { hand: { on: true, sound: 'buzina', volume: 50 } } } } })).status).toBe(400);
    expect((await owner.http.patch(`/api/offices/${officeId}`, { settings: { sounds: { master: 140 } } })).status).toBe(400);
    a.clear();
    const res = await owner.http.patch(`/api/offices/${officeId}`, { settings: { sounds: { master: 80, events: { hand: { on: true, sound: 'ding', volume: 90 }, join: { on: true, sound: 'bolha', volume: 30 } } } } });
    expect(res.status).toBe(200);
    const live = await a.next('office', (d) => d.settings?.sounds?.master === 80);
    expect(live.settings.sounds.events.hand).toEqual({ on: true, sound: 'ding', volume: 90 });
    expect(live.settings.sounds.events.join).toEqual({ on: true, sound: 'bolha', volume: 30 });
    // mandar só um evento não apaga os outros
    expect((await owner.http.patch(`/api/offices/${officeId}`, { settings: { sounds: { events: { wave: { on: false, sound: 'sino', volume: 70 } } } } })).status).toBe(200);
    const after = (await owner.http.get(`/api/offices/${officeId}/admin`)).json.settings.sounds;
    expect(after.master).toBe(80);
    expect(after.events.hand.sound).toBe('ding');
    expect(after.events.wave.on).toBe(false);
    expect(after.events.msgDm).toEqual(before.events.msgDm);
    // outras configurações continuam intactas
    expect((await owner.http.get(`/api/offices/${officeId}/admin`)).json.settings.interactionDistance).toBe(2);
    // volta ao padrão para não afetar os outros testes
    await owner.http.patch(`/api/offices/${officeId}`, { settings: { sounds: before } });
  });

  it('portas: fechadas bloqueiam; X abre e fecha para todos; não fecha com alguém na porta', async () => {
    const grid = buildCollision(map);
    const free = (x: number, y: number) => x >= 0 && y >= 0 && x < map.width && y < map.height && grid[y * map.width + x] === 0;
    const door = map.objects.find((o) => o.type === 'door' && (free(o.x, o.y + 1) || free(o.x, o.y - 1)))!;
    const side = free(door.x, door.y + 1) ? { x: door.x, y: door.y + 1 } : { x: door.x, y: door.y - 1 };
    a.clear();
    a.send('teleport', side);
    const tp = await a.next('tp', (d) => d.id === ana.id);
    expect(tp).toMatchObject(side);
    let e = tp.e;
    a.send('step', { x: door.x, y: door.y, e });
    const c = await a.next('correct');
    expect(c).toMatchObject(side);
    expect((await a.next('notice')).code).toBe('door_closed');
    e = c.e;
    a.send('door', { id: door.id });
    expect(await b.next('door', (d) => d.id === door.id)).toEqual({ id: door.id, open: true });
    a.send('step', { x: door.x, y: door.y, e });
    await b.next('moves', (d) => d.some((m: any) => m[0] === ana.id && m[1] === door.x && m[2] === door.y));
    a.send('door', { id: door.id, open: false });
    expect((await a.next('notice', (d) => d.code === 'door_blocked')).code).toBe('door_blocked');
    a.send('step', { x: side.x, y: side.y, e });
    await sleep(120);
    a.send('door', { id: door.id, open: false });
    expect(await b.next('door', (d) => d.id === door.id && !d.open)).toEqual({ id: door.id, open: false });
    // volta para perto da Bia (os próximos testes contam com isso)
    a.clear();
    a.send('teleport', openSpot());
    await a.next('av', (d) => d.peers.length === 1);
  });

  it('"Não incomodar" bloqueia a conexão e o token do LiveKit', async () => {
    a.send('status', { status: 'DND' });
    const av = await a.next<AvView>('av', (d) => d.room === 'none');
    expect(av.peers).toEqual([]);
    await b.next('av', (d) => d.peers.length === 0);
    expect((await ana.http.post('/api/livekit/token', { officeId, room: 'open' })).status).toBe(403);
    b.send('wave', { to: ana.id });
    expect((await b.next('notice')).code).toBe('wave_dnd');
    a.send('status', { status: 'BUSY' });
    await a.next('av', (d) => d.peers.length === 1);
    expect((await ana.http.post('/api/livekit/token', { officeId, room: 'open' })).json.token).toBeTruthy();
    a.send('status', { status: 'AVAILABLE' });
  });

  it('aceno chega com o nome de quem acenou; o próximo para a mesma pessoa só depois de 30 s', async () => {
    b.send('wave', { to: ana.id });
    expect(await a.next('wave')).toMatchObject({ from: bia.id, name: expect.any(String) });
    expect(await b.next('notice', (d) => d.code === 'wave_sent')).toMatchObject({ to: ana.id });
    b.send('wave', { to: ana.id });
    const wait = await b.next('notice', (d) => d.code === 'wave_wait');
    expect(wait.to).toBe(ana.id);
    expect(wait.seconds).toBeGreaterThan(25);
    expect(wait.seconds).toBeLessThanOrEqual(30);
    await sleep(150);
    expect(a.log.some((m) => m.type === 'wave')).toBe(false);
    // a espera é por pessoa: a Ana pode acenar de volta na hora
    a.send('wave', { to: bia.id });
    expect(await b.next('wave')).toMatchObject({ from: ana.id });
  });

  it('sala privada isola: token só para quem o servidor vê dentro da área', async () => {
    const c = areaCenter(meetingArea);
    expect((await ana.http.post('/api/livekit/token', { officeId, room: meetingArea.id })).status).toBe(403);
    a.send('teleport', { x: meetingArea.rects[0].x, y: meetingArea.rects[0].y + meetingArea.rects[0].h - 1 });
    const av = await a.next<AvView>('av', (d) => d.room === meetingArea.id);
    expect(av.peers).toEqual([]);
    expect((await b.next<AvView>('av', (d) => d.peers.length === 0)).room).toBe('open');
    expect((await ana.http.post('/api/livekit/token', { officeId, room: meetingArea.id })).status).toBe(200);
    expect((await bia.http.post('/api/livekit/token', { officeId, room: meetingArea.id })).status).toBe(403);
    expect((await ana.http.post('/api/livekit/token', { officeId, room: 'open' })).status).toBe(403);
    expect((await ana.http.post('/api/livekit/token', { officeId, room: 'open', aux: true })).status).toBe(200);
    b.send('teleport', { x: c.x + 3, y: meetingArea.rects[0].y + meetingArea.rects[0].h - 1 });
    const both = await a.next<AvView>('av', (d) => d.peers.length === 1);
    expect(both.peers[0]).toEqual({ id: bia.id, d: 0 });
  });

  it('convidado não entra em área "Somente equipe"', async () => {
    const inv = (await admin.http.post(`/api/offices/${officeId}/invites`, { kind: 'GUEST' })).json;
    const g = new Http(srv.url);
    await g.post(`/api/invites/${inv.token}/guest`, { displayName: 'Cliente', acceptNotice: true });
    const rt = await Rt.join(srv.url, g, slug);
    const partners = map.areas.find((x) => x.partners)!;
    const before = hub.room(officeId)!.players.get((await g.get('/api/auth/me')).json.id)!.state;
    const start = { x: before.x, y: before.y };
    rt.send('teleport', areaCenter(partners));
    await sleep(200);
    const after = hub.room(officeId)!.players.get(before.id)!.state;
    expect(after.areaId).toBeNull();
    expect(Math.abs(after.x - start.x) + Math.abs(after.y - start.y)).toBeGreaterThanOrEqual(0);
    // convidado também não vira DJ nem reivindica mesa
    rt.send('music:open', { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
    rt.send('desk:claim', { deskId: mapDesks(map)[0].id });
    await sleep(200);
    expect(hub.room(officeId)!.music.size).toBe(0);
    expect((await g.get(`/api/offices/${officeId}/desks`)).json.every((d: any) => d.userId === null)).toBe(true);
    await rt.leave();
  });

  it('chat: todos, perto e direto', async () => {
    a.clear();
    b.clear();
    a.send('chat', { scope: 'all', text: 'Bom dia, pessoal!' });
    expect((await b.next('chat')).text).toBe('Bom dia, pessoal!');
    a.send('chat', { scope: 'dm', to: bia.id, text: 'só pra você' });
    expect(await b.next('chat', (d) => d.scope === 'dm')).toMatchObject({ fromName: 'Ana', toId: bia.id });
    a.send('chat', { scope: 'near', text: 'quem está na sala' });
    expect((await b.next('chat', (d) => d.scope === 'near')).text).toBe('quem está na sala');
    await sleep(100);
    const hist = (await bia.http.get(`/api/offices/${officeId}/chat`)).json;
    expect(hist.map((m: any) => m.text)).toEqual(['Bom dia, pessoal!', 'só pra você', 'quem está na sala']);
    const ownerHist = (await owner.http.get(`/api/offices/${officeId}/chat`)).json;
    expect(ownerHist.map((m: any) => m.text)).toEqual(['Bom dia, pessoal!']);
  });

  it('mesas: reivindicar, deixar nota e decorar a própria mesa', async () => {
    const desk = mapDesks(map).find((d) => !d.props?.partner)!;
    a.send('desk:claim', { deskId: desk.id });
    const desks = await b.next('desks', (d) => d.some((x: any) => x.userId === ana.id));
    expect(desks.find((x: any) => x.id === desk.id)).toMatchObject({ userName: 'Ana', online: true });
    b.send('desk:claim', { deskId: desk.id });
    expect((await b.next('notice', (d) => d.code === 'desk_taken')).code).toBe('desk_taken');
    b.send('desk:item', { deskId: desk.id, kind: 'gift', content: 'Parabéns pelo fechamento!', emoji: '🎂' });
    expect(await a.next('deskitem')).toMatchObject({ kind: 'gift', authorName: 'Bia', emoji: '🎂' });
    // decoração: só dentro da zona da própria mesa
    a.send('decor:add', { type: 'plant_small', x: desk.x, y: desk.y });
    const patch = await b.next('map:patch');
    expect(patch.add[0]).toMatchObject({ type: 'plant_small', ownerDeskId: desk.id });
    a.send('decor:add', { type: 'plant_small', x: desk.x + 9, y: desk.y });
    expect((await a.next('notice', (d) => d.code === 'decor_invalid')).code).toBe('decor_invalid');
    b.send('decor:remove', { id: patch.add[0].id });
    await sleep(150);
    expect(hub.room(officeId)!.map.objects.some((o) => o.id === patch.add[0].id)).toBe(true);
  });

  it('Build Tool: cor da decoração e look da própria mesa por cima do mapa publicado; "Deixar o posto" volta ao inicial', async () => {
    const desk = mapDesks(map).find((d) => !d.props?.partner)!;
    const room = hub.room(officeId)!;
    const lookOf = (desks: any[]) => desks.find((x: any) => x.id === desk.id)?.look ?? null;
    // setups e cor diferentes dos do mapa publicado (o gerador sorteia o setup de cada mesa)
    const [s1, s2] = DESK_SETUPS.map((x) => x.id).filter((id) => id !== objSetup(desk)!.id);
    const c1 = objectColors(desk.type).map((c) => c.id).find((id) => id !== objColor(desk)!.id)!;
    // decoração com cor: a variante é validada no servidor; a padrão não é gravada
    a.send('decor:add', { type: 'mug', x: desk.x + 1, y: desk.y, color: 'gold' });
    const added = (await b.next('map:patch', (d) => d.add[0]?.type === 'mug')).add[0];
    expect(added).toMatchObject({ type: 'mug', color: 'gold', ownerDeskId: desk.id });
    a.send('decor:add', { type: 'mug', x: desk.x + 2, y: desk.y, color: 'arco-iris' });
    expect((await a.next('notice', (d) => d.code === 'decor_invalid')).code).toBe('decor_invalid');
    // trocar a cor de um objeto já colocado: só quem pôs, na própria mesa
    a.send('decor:color', { id: added.id, color: 'black' });
    const recolor = await b.next('map:patch', (d) => d.remove[0] === added.id);
    expect(recolor.add[0]).toMatchObject({ id: added.id, x: added.x, y: added.y, color: 'black' });
    b.send('decor:color', { id: added.id, color: 'gold' });
    a.send('decor:color', { id: added.id, color: 'arco-iris' });
    expect((await a.next('notice', (d) => d.code === 'decor_invalid')).code).toBe('decor_invalid');
    await sleep(150);
    expect(room.map.objects.find((o) => o.id === added.id)?.color).toBe('black');
    a.send('decor:color', { id: added.id, color: 'white' }); // a padrão da caneca: o campo sai
    expect('color' in (await b.next('map:patch', (d) => d.remove[0] === added.id)).add[0]).toBe(false);

    // arrastar na Build Tool: move dentro da área da mesa; fora dela, em cima do assento ou de outra peça, não
    const seat = deskSeat(desk);
    const zone = deskZone(desk);
    let free: { x: number; y: number } | null = null;
    for (let y = zone.y; y < zone.y + zone.h && !free; y++)
      for (let x = zone.x; x < zone.x + zone.w && !free; x++) if (!(x === seat.x && y === seat.y) && !(x === added.x && y === added.y) && !room.map.objects.some((o) => o.ownerDeskId === desk.id && o.x === x && o.y === y)) free = { x, y };
    a.send('decor:move', { id: added.id, ...free! });
    const moved = (await b.next('map:patch', (d) => d.remove[0] === added.id)).add[0];
    expect(moved).toMatchObject({ id: added.id, x: free!.x, y: free!.y, ownerDeskId: desk.id });
    a.send('decor:move', { id: added.id, x: zone.x + zone.w + 3, y: zone.y });
    expect((await a.next('notice', (d) => d.code === 'decor_invalid')).code).toBe('decor_invalid');
    a.send('decor:move', { id: added.id, x: seat.x, y: seat.y });
    expect((await a.next('notice', (d) => d.code === 'decor_invalid')).code).toBe('decor_invalid');
    b.send('decor:move', { id: added.id, x: added.x, y: added.y });
    await sleep(150);
    expect(room.map.objects.find((o) => o.id === added.id)).toMatchObject({ x: free!.x, y: free!.y });

    // decoração em mesa de 3 blocos: o 3º bloco também é tampo (a planta grande, sólida, não vai nele)
    const live = room.map.objects.find((o) => o.id === desk.id)!;
    live.type = 'desk_wide';
    try {
      a.send('decor:add', { type: 'plant', x: desk.x + 2, y: desk.y });
      expect((await a.next('notice', (d) => d.code === 'decor_invalid')).code).toBe('decor_invalid');
    } finally {
      live.type = 'desk';
    }

    // look da mesa: cor e setup escolhidos pela dona, para todos, sem mudar o mapa publicado
    a.send('desk:look', { color: c1, setup: s1 });
    expect(lookOf(await b.next('desks', (d) => lookOf(d)?.setup === s1))).toEqual({ color: c1, setup: s1 });
    a.send('desk:look', { setup: 'tres-monitores' });
    expect((await a.next('notice', (d) => d.code === 'desk_look_invalid')).code).toBe('desk_look_invalid');
    a.send('desk:look', { color: 'arco-iris' });
    expect((await a.next('notice', (d) => d.code === 'desk_look_invalid')).code).toBe('desk_look_invalid');
    // funcionária não mexe na mesa de outra pessoa
    b.send('desk:look', { deskId: desk.id, setup: 'aio' });
    expect((await b.next('notice', (d) => d.code === 'desk_look_invalid')).code).toBe('desk_look_invalid');
    a.send('desk:look', { setup: s2 }); // só o setup: a cor escolhida continua
    expect(lookOf(await b.next('desks', (d) => lookOf(d)?.setup === s2))).toEqual({ color: c1, setup: s2 });
    // o mapa publicado (planta) não muda: nem na sala, nem no banco
    const plan = (o: any) => ({ setup: o?.setup, color: o?.color });
    expect(plan(room.map.objects.find((o) => o.id === desk.id))).toEqual(plan(desk));
    const published = (await admin.http.get(`/api/offices/${officeId}/map`)).json.map;
    expect(plan(published.objects.find((o: any) => o.id === desk.id))).toEqual(plan(desk));
    // quem entra depois já recebe o look (na entrada e na lista de mesas)
    expect(lookOf((await bia.http.post(`/api/offices/${slug}/enter`)).json.desks)).toEqual({ color: c1, setup: s2 });
    expect(lookOf((await bia.http.get(`/api/offices/${officeId}/desks`)).json)).toEqual({ color: c1, setup: s2 });
    // escolher o que o mapa publicado já tem não é personalização: o campo sai do look
    a.send('desk:look', { setup: objSetup(desk)!.id });
    expect(lookOf(await b.next('desks', (d) => lookOf(d)?.color === c1 && !lookOf(d)?.setup))).toEqual({ color: c1 });
    a.send('desk:look', { setup: s2 });
    await b.next('desks', (d) => lookOf(d)?.setup === s2);
    // voltar um campo ao do mapa publicado: o look guarda só o que muda
    a.send('desk:look', { color: null });
    expect(lookOf(await b.next('desks', (d) => lookOf(d)?.setup === s2 && !lookOf(d)?.color))).toEqual({ setup: s2 });

    // "Deixar o posto": a mesa fica livre e volta ao setup e à cor do mapa publicado
    a.send('desk:release');
    const freed = await b.next('desks', (d) => d.find((x: any) => x.id === desk.id)?.userId === null);
    expect(lookOf(freed)).toBeNull();
    expect(lookOf((await bia.http.get(`/api/offices/${officeId}/desks`)).json)).toBeNull();
    // mesa livre não tem look
    a.send('desk:look', { deskId: desk.id, setup: s1 });
    expect((await a.next('notice', (d) => d.code === 'desk_look_invalid')).code).toBe('desk_look_invalid');
    // pegar a mesa de novo começa do setup inicial
    a.send('desk:claim', { deskId: desk.id });
    const back = await b.next('desks', (d) => d.find((x: any) => x.id === desk.id)?.userId === ana.id);
    expect(lookOf(back)).toBeNull();
    a.send('decor:remove', { id: added.id });
    await b.next('map:patch', (d) => d.remove[0] === added.id && !d.add.length);
  });

  it('Build Tool: modelo da mesa, cadeira e tapete só na própria mesa, sem mexer no mapa publicado', async () => {
    const desk = mapDesks(map).find((d) => !d.props?.partner)!;
    const room = hub.room(officeId)!;
    const lookOf = (desks: any[]) => desks.find((x: any) => x.id === desk.id)?.look ?? null;
    const before = JSON.stringify(room.map.objects);
    a.send('desk:look', { type: 'desk_gamer', color: 'pink', chair: 'chair_gamer', chairColor: 'pink', rug: 'graphite' });
    expect(lookOf(await b.next('desks', (d) => lookOf(d)?.rug === 'graphite'))).toEqual({ type: 'desk_gamer', color: 'pink', chair: 'chair_gamer', chairColor: 'pink', rug: 'graphite' });
    // o que não existe é recusado: modelo de outro tamanho, cadeira fora da lista, cor que o tipo não tem
    for (const bad of [{ type: 'desk_wide' }, { chair: 'sofa' }, { rug: 'arco-iris' }, { chairColor: 'arco-iris' }, { color: 'walnut' }]) {
      a.send('desk:look', bad);
      expect((await a.next('notice', (d) => d.code === 'desk_look_invalid')).code).toBe('desk_look_invalid');
    }
    // outra funcionária não mexe na mesa dela
    b.send('desk:look', { deskId: desk.id, rug: 'sand' });
    expect((await b.next('notice', (d) => d.code === 'desk_look_invalid')).code).toBe('desk_look_invalid');
    // nada disso entra no mapa da sala (nem tapete, nem cadeira trocada, nem modelo)
    expect(JSON.stringify(room.map.objects)).toBe(before);
    // trocar o modelo de novo tira a cor que o novo não tem
    a.send('desk:look', { type: 'desk_glass' });
    const glass = lookOf(await b.next('desks', (d) => lookOf(d)?.type === 'desk_glass'));
    expect(glass).toEqual({ type: 'desk_glass', chair: 'chair_gamer', chairColor: 'pink', rug: 'graphite' });
    a.send('desk:look', { rug: null });
    expect(lookOf(await b.next('desks', (d) => lookOf(d) && !lookOf(d).rug))).toEqual({ type: 'desk_glass', chair: 'chair_gamer', chairColor: 'pink' });
    a.send('desk:look', { reset: true });
    expect(lookOf(await b.next('desks', (d) => !lookOf(d)))).toBeNull();
  });

  it('mesa dos sócios: funcionária não pega; e mensagem em excesso é descartada (limite por pessoa)', async () => {
    const partnerDesk = mapDesks(map).find((d) => d.props?.partner);
    if (partnerDesk) {
      b.send('desk:claim', { deskId: partnerDesk.id });
      expect((await b.next('notice', (d) => d.code === 'desk_reserved')).code).toBe('desk_reserved');
    }
    // 40 recados de uma vez: passam só os da rajada (10); o resto é descartado sem derrubar ninguém
    const before = b.log.length;
    for (let i = 0; i < 40; i++) a.send('chat', { scope: 'all', text: `flood ${i}` });
    await sleep(400);
    const got = b.log.slice(before).filter((m) => m.type === 'chat' && String(m.data.text).startsWith('flood')).length;
    expect(got).toBeGreaterThan(0);
    expect(got).toBeLessThanOrEqual(11);
    b.log.splice(0, b.log.length);
  });

  it('ao entrar, quem tem mesa aparece sentado nela (também a do sócio, dentro da Sala do Sócio)', async () => {
    const meOf = (rt: Rt) => rt.init.players.find((p: any) => p.id === rt.init.me);
    const rejoinAt = async (deskId: string) => {
      const o = await Rt.join(srv.url, owner.http, slug);
      o.send('desk:claim', { deskId });
      await o.next('desks', (d) => d.some((x: any) => x.id === deskId && x.userId === o.init.me));
      await o.room.leave();
      await sleep(150);
      return Rt.join(srv.url, owner.http, slug);
    };
    // mesa comum
    const taken = new Set(((await owner.http.get(`/api/offices/${officeId}/desks`)).json as any[]).filter((d) => d.userId).map((d) => d.id));
    const desk = mapDesks(map).find((d) => !d.props?.partner && !taken.has(d.id))!;
    let o = await rejoinAt(desk.id);
    expect(meOf(o)).toMatchObject({ ...deskSeat(desk), deskId: desk.id });
    await o.room.leave();
    await sleep(150);
    // mesa do sócio, que fica dentro de uma área privada "Somente equipe"
    const partnerDesk = mapDesks(map).find((d) => d.props?.partner && !taken.has(d.id));
    if (partnerDesk) {
      o = await rejoinAt(partnerDesk.id);
      const me = meOf(o);
      expect(me).toMatchObject({ ...deskSeat(partnerDesk), deskId: partnerDesk.id });
      expect(me.areaId).toBeTruthy();
    }
    // sem mesa: volta para a área de entrada
    o.send('desk:release', {});
    await o.next('desks', (d) => !d.some((x: any) => x.userId === o.init.me));
    await o.room.leave();
    await sleep(150);
    o = await Rt.join(srv.url, owner.http, slug);
    const me = meOf(o);
    expect(me.deskId).toBeNull();
    expect(me.areaId).toBeNull();
    await o.room.leave();
    await sleep(150);
    for (const rt of [a, b]) rt.log.splice(0, rt.log.length);
  });

  it('rádio: abrir, entrar, fila, controles e troca de DJ', async () => {
    a.send('music:open', { url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ', name: 'Lo-fi' });
    let chs = await b.next('music', (d) => d.length === 1);
    expect(chs[0]).toMatchObject({ name: 'Lo-fi', djName: 'Ana', playing: true, index: 0 });
    b.send('music:join', { id: chs[0].id });
    chs = await a.next('music', (d) => d[0]?.listeners.length === 2);
    b.send('music:add', { id: chs[0].id, url: 'https://youtu.be/9bZkp7q19f0' });
    chs = await a.next('music', (d) => d[0]?.queue.length === 2);
    b.send('music:control', { id: chs[0].id, action: 'pause' }); // não é DJ: ignorado
    a.send('music:control', { id: chs[0].id, action: 'lock' });
    chs = await b.next('music', (d) => d[0]?.locked === true);
    expect(chs[0].playing).toBe(true);
    b.send('music:add', { id: chs[0].id, url: 'https://youtu.be/kJQP7kiw5Fk' });
    expect((await b.next('notice', (d) => d.code === 'music_locked')).code).toBe('music_locked');
    a.send('music:control', { id: chs[0].id, action: 'next' });
    chs = await b.next('music', (d) => d[0]?.index === 1);
    a.send('music:leave');
    chs = await b.next('music', (d) => d[0]?.djId === bia.id);
    expect(chs[0].djName).toBe('Bia');
    b.send('music:control', { id: chs[0].id, action: 'close' });
    await a.next('music', (d) => d.length === 0);
  });

  it('notas de reunião: grava, transcreve por falante, envia e-mail e guarda cópia', async () => {
    await admin.http.patch(`/api/offices/${officeId}`, { settings: { notesRecipients: ['diretoria@example.com'] } });
    const dir = path.join(config.meetingsDir);
    const started: string[] = [];
    recorder.listAudioTracks = async () => [
      { identity: ana.id, name: 'Ana', trackSid: 'TR_ana' },
      { identity: bia.id, name: 'Bia', trackSid: 'TR_bia' },
    ];
    recorder.start = async (_room, trackSid, filepath) => {
      fs.mkdirSync(path.dirname(filepath), { recursive: true });
      fs.writeFileSync(filepath, 'audio-falso');
      started.push(trackSid);
      return `EG_${trackSid}`;
    };
    recorder.stop = async () => {};
    recorder.startTimes = async () => new Map();
    transcriber.transcribeFile = async (file) =>
      file.includes('TR_ana')
        ? [
            { start: 1, end: 3, text: 'Vamos fechar a campanha hoje.' },
            { start: 12, end: 14, text: 'Eu subo os criativos.' },
          ]
        : [{ start: 6, end: 9, text: 'Fechado, eu reviso o orçamento.' }];

    // fora da sala não pode iniciar
    expect((await owner.http.post('/api/meetings/start', { officeId, areaId: meetingArea.id })).status).toBe(403);
    const st = await ana.http.post('/api/meetings/start', { officeId, areaId: meetingArea.id });
    expect(st.status).toBe(200);
    expect(await b.next('rec')).toMatchObject({ areaId: meetingArea.id, active: true });
    expect((await bia.http.post('/api/meetings/start', { officeId, areaId: meetingArea.id })).status).toBe(409);
    await sleep(300);
    expect(started.sort()).toEqual(['TR_ana', 'TR_bia']);
    expect((await bia.http.post('/api/meetings/stop', { officeId, areaId: meetingArea.id })).status).toBe(200);
    expect(await a.next('rec', (d) => d.active === false)).toMatchObject({ areaId: meetingArea.id });

    let detail: any;
    for (let i = 0; i < 40; i++) {
      detail = (await admin.http.get(`/api/meetings/${st.json.meetingId}`)).json;
      if (detail.meeting.status === 'done') break;
      await sleep(100);
    }
    expect(detail.meeting.status).toBe('done');
    const t: string = detail.note.transcript;
    expect(t).toContain('Sala de Reunião 1');
    expect(t).toContain('Participantes:** Ana, Bia');
    expect(t.indexOf('Ana: Vamos fechar')).toBeLessThan(t.indexOf('Bia: Fechado'));
    expect(t.indexOf('Bia: Fechado')).toBeLessThan(t.indexOf('Ana: Eu subo'));
    expect(detail.note.sentTo).toEqual(['diretoria@example.com']);
    expect(testOutbox).toHaveLength(1);
    expect(testOutbox[0].subject).toContain('Notas da reunião — Sala de Reunião 1');
    expect(testOutbox[0].attachments?.[0].filename).toMatch(/\.md$/);
    // painel do ADM: lista, busca no texto, áudio e download; funcionário não vê
    expect((await admin.http.get(`/api/offices/${officeId}/meetings?q=criativos`)).json).toHaveLength(1);
    expect((await admin.http.get(`/api/offices/${officeId}/meetings?q=inexistente`)).json).toHaveLength(0);
    expect((await admin.http.get(`/api/meetings/${st.json.meetingId}/audio/${detail.tracks[0].id}`)).text).toBe('audio-falso');
    // o player pede pedaços do arquivo (para mostrar a duração e pular para outro ponto)
    const part = await fetch(`${srv.url}/api/meetings/${st.json.meetingId}/audio/${detail.tracks[0].id}`, { headers: { cookie: admin.http.cookie, range: 'bytes=6-' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 6-10/11');
    expect(await part.text()).toBe('falso');
    expect((await fetch(`${srv.url}/api/meetings/${st.json.meetingId}/audio/${detail.tracks[0].id}`, { headers: { cookie: admin.http.cookie, range: 'bytes=99-' } })).status).toBe(416);
    expect((await admin.http.get(`/api/meetings/${st.json.meetingId}/transcript`)).text).toContain('## Transcrição');
    expect((await ana.http.get(`/api/meetings/${st.json.meetingId}`)).status).toBe(403);
    expect(fs.existsSync(dir)).toBe(true);

    // o Whisper falhou em todas as faixas: a reunião fica "falhou" (e não "pronta"), com o motivo
    const working = transcriber.transcribeFile;
    transcriber.transcribeFile = async () => {
      throw new Error('o serviço de transcrição (Whisper) não está aceitando conexões');
    };
    expect((await ana.http.post(`/api/meetings/${st.json.meetingId}/retranscribe`)).status).toBe(403);
    expect((await admin.http.post(`/api/meetings/${st.json.meetingId}/retranscribe`)).status).toBe(200);
    for (let i = 0; i < 40; i++) {
      detail = (await admin.http.get(`/api/meetings/${st.json.meetingId}`)).json;
      if (detail.meeting.status !== 'processing') break;
      await sleep(100);
    }
    expect(detail.meeting.status).toBe('failed');
    expect(detail.note.emailError).toContain('Nada foi transcrito');
    expect(detail.meeting.error).toContain('Falha ao transcrever o áudio de Ana: o serviço de transcrição (Whisper) não está aceitando conexões');
    // Whisper de volta: "Transcrever de novo" refaz a nota e manda o e-mail outra vez
    transcriber.transcribeFile = working;
    expect((await admin.http.post(`/api/meetings/${st.json.meetingId}/retranscribe`)).status).toBe(200);
    for (let i = 0; i < 40; i++) {
      detail = (await admin.http.get(`/api/meetings/${st.json.meetingId}`)).json;
      if (detail.meeting.status === 'done') break;
      await sleep(100);
    }
    expect(detail.meeting.status).toBe('done');
    expect(detail.meeting.error).toBeNull();
    expect(detail.note.transcript).toContain('Ana: Vamos fechar');
    expect(detail.note.transcript).not.toContain('Falha ao transcrever');
    // a tentativa que falhou não mandou e-mail; a que deu certo, sim
    expect(testOutbox).toHaveLength(2);
  });

  it('analytics: horas online, status e chamadas por pessoa (inclui admins)', async () => {
    const adm = await Rt.join(srv.url, admin.http, slug);
    await sleep(250);
    const data = (await admin.http.get(`/api/offices/${officeId}/analytics`)).json;
    const row = (name: string) => data.rows.find((r: any) => r.name === name);
    expect(row('Ana').onlineMs).toBeGreaterThan(500);
    expect(row('Ana').status.DND).toBeGreaterThan(0);
    expect(row('Ana').status.BUSY).toBeGreaterThan(0);
    expect(row('Ana').callMs).toBeGreaterThan(0);
    expect(row('Ana').callWith[0].name).toBe('Bia');
    expect(row('Ana').callAreas.map((c: any) => c.name)).toContain('Sala de Reunião 1');
    expect(row('Ana').current).toMatchObject({ status: 'AVAILABLE', area: 'Sala de Reunião 1', inCall: true });
    expect(row('Gestora')).toBeTruthy();
    const csv = await admin.http.get(`/api/offices/${officeId}/analytics.csv`);
    expect(csv.text).toContain('Pessoa;Papel;Online');
    expect(csv.text).toContain('Ana;EMPLOYEE');
    const tl = (await admin.http.get(`/api/offices/${officeId}/analytics/person/${ana.id}`)).json;
    expect(tl.span).toBe('day');
    expect(tl.totals.DND).toBeGreaterThan(0);
    expect(tl.totals.BUSY).toBeGreaterThan(0);
    expect(tl.totals.CALL).toBeGreaterThan(0);
    expect(tl.buckets.length).toBeGreaterThanOrEqual(23);
    expect(tl.sessions[0]).toMatchObject({ startReason: 'open', end: null });
    expect(tl.calls[0].with).toBe('Bia');
    const wk = (await admin.http.get(`/api/offices/${officeId}/analytics/person/${ana.id}?span=week`)).json;
    expect(wk.buckets).toHaveLength(7);
    expect(wk.days).toHaveLength(7);
    expect(wk.days.some((d: any) => d.onlineMs > 0)).toBe(true);
    // ausência conta como inativo
    a.send('away', { away: true });
    await sleep(200);
    const again = (await admin.http.get(`/api/offices/${officeId}/analytics`)).json;
    expect(again.rows.find((r: any) => r.name === 'Ana').status.AWAY).toBeGreaterThan(0);
    // "Ausente" é manual: escolher outro status tira o Ausente
    a.send('status', { status: 'BUSY' });
    await sleep(200);
    const back = (await admin.http.get(`/api/offices/${officeId}/analytics`)).json;
    expect(back.rows.find((r: any) => r.name === 'Ana').current.status).toBe('BUSY');
    a.send('status', { status: 'AVAILABLE' });
    await sleep(100);
    await adm.leave();
  });

  it('tampa fechada / suspensão: o avatar sai, o painel registra o motivo e para de contar', async () => {
    const stats = async () => (await admin.http.get(`/api/offices/${officeId}/analytics/person/${admin.id}`)).json;
    // fechou a tampa: o app avisa o motivo e sai na hora
    let adm = await Rt.join(srv.url, admin.http, slug, { client: 'mac' });
    await sleep(150);
    adm.send('bye', { reason: 'lid' });
    await adm.leave();
    expect((await a.next('leave', (d) => d.id === admin.id)).id).toBe(admin.id);
    await sleep(150);
    let s1 = await stats();
    const lidSession = s1.sessions[s1.sessions.length - 1];
    expect(lidSession).toMatchObject({ endReason: 'lid', client: 'mac' });
    expect(s1.sleepExits).toBeGreaterThanOrEqual(1);
    // o tempo parou de contar
    const online1 = s1.onlineMs;
    await sleep(300);
    expect((await stats()).onlineMs).toBe(online1);
    // o computador acordou: entra de novo
    adm = await Rt.join(srv.url, admin.http, slug, { reason: 'resume', client: 'mac' });
    await sleep(150);
    s1 = await stats();
    expect(s1.sessions[s1.sessions.length - 1]).toMatchObject({ startReason: 'resume', end: null });
    // inatividade (app desktop): vira "Inativo", fora de call
    adm.send('idle', { idle: true, since: Date.now() - 60_000 });
    await sleep(300);
    adm.send('idle', { idle: false });
    await sleep(100);
    expect((await stats()).totals.IDLE).toBeGreaterThan(0);
    // a conexão caiu sem aviso (o computador dormiu antes): na volta, o aviso guardado corrige a saída
    const sleptAt = Date.now() - 50;
    await sleep(100);
    (adm.room as any).connection.close(4100);
    // o servidor segura a pessoa (avatar com "conexão instável") esperando a reconexão
    await a.next('update', (d) => d.id === admin.id && d.patch.weak === true);
    adm = await Rt.join(srv.url, admin.http, slug, { reason: 'resume', slept: { at: sleptAt, reason: 'sleep_idle' } });
    await a.next('leave', (d) => d.id === admin.id);
    await sleep(150);
    s1 = await stats();
    const fixed = s1.sessions[s1.sessions.length - 2];
    expect(fixed.endReason).toBe('sleep_idle');
    expect(fixed.end).toBe(Math.max(fixed.start, sleptAt));
    // no registro de Conexão e quedas não aparece como queda: vira "o computador dormiu"
    const net = (await admin.http.get(`/api/offices/${officeId}/net`)).json;
    const mine = net.events.filter((e: any) => e.subjectId === admin.id && e.at >= sleptAt - 1000);
    expect(mine.some((e: any) => e.kind === 'ws_drop')).toBe(false);
    const slept = mine.find((e: any) => e.kind === 'sleep');
    expect(slept).toMatchObject({ severity: 'info', reason: 'O computador dormiu por inatividade' });
    expect(slept.detail.replaced.ws_drop).toBeGreaterThanOrEqual(1);
    // aviso do app guardado durante a suspensão e mandado depois também não entra como queda
    await admin.http.post('/api/telemetry', { officeId, client: 'win', events: [{ kind: 'rtc_reconnecting', at: sleptAt + 20, reason: 'A mídia parou' }, { kind: 'rtc_poor', at: sleptAt + 20 }] });
    const after = (await admin.http.get(`/api/offices/${officeId}/net`)).json.events.filter((e: any) => e.subjectId === admin.id && e.at >= sleptAt - 1000);
    expect(after.some((e: any) => e.kind === 'rtc_reconnecting')).toBe(false);
    expect(after.some((e: any) => e.kind === 'rtc_poor')).toBe(true);
    // motivo inventado pelo cliente é ignorado
    adm.send('bye', { reason: 'kicked' });
    await adm.leave();
    await sleep(150);
    s1 = await stats();
    expect(s1.sessions[s1.sessions.length - 1].endReason).toBe('left');
    const off = (await admin.http.get(`/api/offices/${officeId}/analytics`)).json.rows.find((r: any) => r.id === admin.id);
    expect(off.sleepExits).toBeGreaterThanOrEqual(2);
    expect(off.idleMs).toBeGreaterThan(0);
  });

  it('queda rápida de conexão: volta sozinho sem sair do escritório nem da call, e o painel registra', async () => {
    const spot = openSpot();
    a.send('teleport', spot);
    b.send('teleport', { x: spot.x + 1, y: spot.y });
    await a.next<AvView>('av', (d: AvView) => d.peers.some((p) => p.id === bia.id));
    a.clear();
    const online = hub.onlineCount(officeId);
    const token = b.drop();
    // o avatar continua, marcado como "conexão instável"
    await a.next('update', (d) => d.id === bia.id && d.patch.weak === true);
    expect(hub.onlineCount(officeId)).toBe(online);
    await sleep(200);
    await b.reconnect(srv.url, token);
    expect(b.init.resumed).toBe(true);
    expect(b.init.players.find((p: any) => p.id === bia.id).weak).toBe(false);
    await a.next('update', (d) => d.id === bia.id && d.patch.weak === false);
    // ninguém saiu e a call seguiu
    expect(a.log.some((m) => m.type === 'leave' && m.data.id === bia.id)).toBe(false);
    await b.next<AvView>('av', (d: AvView) => d.peers.some((p) => p.id === ana.id));
    b.send('chat', { scope: 'all', text: 'voltei' });
    await a.next('chat', (m) => m.text === 'voltei');
    await sleep(150);
    const r = (await admin.http.get(`/api/offices/${officeId}/net`)).json;
    const mine = r.events.filter((e: any) => e.subjectId === bia.id);
    expect(mine.map((e: any) => e.kind)).toEqual(expect.arrayContaining(['ws_drop', 'ws_resumed']));
    const drop = mine.find((e: any) => e.kind === 'ws_drop');
    expect(drop.reason).toContain('código 4100');
    expect(drop.detail.inCall).toBe(true);
    expect(mine.find((e: any) => e.kind === 'ws_resumed').durationMs).toBeGreaterThanOrEqual(150);
    expect(r.summary.resumed).toBeGreaterThanOrEqual(1);
    expect(r.people.find((p: any) => p.subjectId === bia.id).officeDrops).toBeGreaterThanOrEqual(1);
    // funcionária não vê o painel
    expect((await ana.http.get(`/api/offices/${officeId}/net`)).status).toBe(403);
  });

  it('queda longa: depois do prazo sai do escritório; ao voltar, o painel mostra quanto tempo ficou fora', async () => {
    const prazo = RECONNECT.seconds;
    RECONNECT.seconds = 1;
    try {
      b.drop();
      await a.next('update', (d) => d.id === bia.id && d.patch.weak === true);
      await a.next('leave', (d) => d.id === bia.id, 4000);
      expect(hub.room(officeId)?.players.has(bia.id)).toBe(false);
      b = await Rt.join(srv.url, bia.http, slug, { reason: 'reconnect', client: 'web' });
      await sleep(150);
      const r = (await admin.http.get(`/api/offices/${officeId}/net?subject=${bia.id}`)).json;
      const kinds = r.events.map((e: any) => e.kind);
      expect(kinds).toEqual(expect.arrayContaining(['ws_lost', 'ws_rejoin']));
      expect(r.events.every((e: any) => e.subjectId === bia.id)).toBe(true);
      expect(r.events.find((e: any) => e.kind === 'ws_rejoin').durationMs).toBeGreaterThanOrEqual(1000);
      const s = (await admin.http.get(`/api/offices/${officeId}/analytics/person/${bia.id}`)).json;
      expect(s.sessions[s.sessions.length - 2].endReason).toBe('connection_lost');
    } finally {
      RECONNECT.seconds = prazo;
    }
  });

  it('voz primeiro: o mesmo app voltando de uma queda reaparece onde estava (mesma call), sem "abriu em outro lugar"', async () => {
    const spot = openSpot();
    b.send('teleport', { x: spot.x + 3, y: spot.y });
    const tp = await b.next('tp', (d) => d.id === bia.id);
    const t0 = Date.now();
    // a internet sumiu no meio do caminho: o app larga a conexão velha e entra de novo antes de o
    // servidor perceber a queda
    const again = await Rt.join(srv.url, bia.http, slug, { reason: 'reconnect', client: 'web' });
    expect(again.init.players.find((p: any) => p.id === bia.id)).toMatchObject({ x: tp.x, y: tp.y });
    b = again;
    await sleep(150);
    const r = (await admin.http.get(`/api/offices/${officeId}/net?subject=${bia.id}`)).json;
    expect(r.events.some((e: any) => e.kind === 'other_session' && e.at >= t0)).toBe(false);
    expect(r.events.some((e: any) => e.kind === 'ws_rejoin' && e.at >= t0)).toBe(true);
  });

  it('abrir em dois lugares derruba a sessão anterior e fica registrado', async () => {
    const again = await Rt.join(srv.url, ana.http, slug, { client: 'web' });
    expect((await a.next('kick')).reason).toBe('other_session');
    a = again;
    await sleep(150);
    const r = (await admin.http.get(`/api/offices/${officeId}/net?subject=${ana.id}`)).json;
    const ev = r.events.find((e: any) => e.kind === 'other_session');
    expect(ev.reason).toContain('navegador');
    expect(r.diagnosis.some((d: any) => d.title.includes('dois lugares'))).toBe(true);
  });

  it('telemetria do app: eventos de áudio/vídeo e qualidade da call viram diagnóstico e CSV', async () => {
    const now = Date.now();
    const sample = (i: number) => ({ at: now - (4 - i) * 30_000, rttMs: 120, jitterMs: 25, inLossPct: 8, outLossPct: 1, concealPct: 6, outKbps: 900, transport: 'tcp', quality: 'poor', limit: 'bandwidth', wsRttMs: 80, net: '4g' });
    const res = await ana.http.post('/api/telemetry', {
      officeId,
      client: 'win',
      events: [
        { kind: 'rtc_reconnecting', at: now - 5000, reason: 'mídia caiu' },
        { kind: 'rtc_reconnected', at: now - 2500, durationMs: 2500 },
        { kind: 'server_crash', at: now },
        { kind: 'net_offline', at: now - 3 * 86400_000 },
      ],
      samples: [0, 1, 2, 3].map(sample),
    });
    expect(res.status).toBe(200);
    // só os tipos do app, e só horários recentes
    expect(res.json).toMatchObject({ events: 2, samples: 4 });
    expect((await ana.http.post('/api/telemetry', { officeId: 'outro', events: [] })).status).toBe(403);
    const r = (await admin.http.get(`/api/offices/${officeId}/net`)).json;
    const p = r.people.find((x: any) => x.subjectId === ana.id);
    expect(p).toMatchObject({ transport: 'tcp', avgInLossPct: 8, avgConcealPct: 6, poorPct: 100, client: 'win' });
    expect(p.avDrops).toBeGreaterThanOrEqual(1);
    expect(r.diagnosis.some((d: any) => d.title.includes('UDP'))).toBe(true);
    expect(r.diagnosis.some((d: any) => d.title.includes('picotado'))).toBe(true);
    expect(r.events.some((e: any) => e.kind === 'server_crash' && e.subjectId === ana.id)).toBe(false);
    const av = (await admin.http.get(`/api/offices/${officeId}/net?group=av`)).json;
    expect(av.events.length).toBeGreaterThan(0);
    expect(av.events.every((e: any) => e.group === 'av')).toBe(true);
    const csv = await admin.http.get(`/api/offices/${officeId}/net.csv`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Áudio e vídeo reconectando');
    expect(csv.text.split('\n')[0]).toContain('motivo');
  });

  it('saúde do servidor e início: amostra a VPS, percebe serviço fora e diferencia atualização de queda', async () => {
    const s1 = await health.tick();
    expect(s1?.dbMs).toBeTypeOf('number');
    expect(s1?.online).toBeGreaterThanOrEqual(2);
    expect(s1?.memPct).toBeGreaterThan(0);
    // sem LiveKit no teste: 2 amostras sem resposta abrem o incidente
    await health.tick();
    const now = (await admin.http.get(`/api/offices/${officeId}/net/now`)).json;
    expect(now.open.down.some((d: any) => d.dep === 'livekit')).toBe(true);
    const t = Date.now();
    await recordBoot({ heartbeat: t - 40_000, shutdown: { at: t - 30_000 }, update: { at: t - 60_000, to: '9.9.9' }, lastVersion: '0.0.1', crash: null }, t);
    await recordBoot({ heartbeat: t - 90_000, shutdown: null, update: null, lastVersion: config.version, crash: null }, t);
    await recordBoot({ heartbeat: t - 20_000, shutdown: null, update: null, lastVersion: config.version, crash: { at: t - 15_000, kind: 'uncaughtException', message: 'falhou X' } }, t);
    const r = (await admin.http.get(`/api/offices/${officeId}/net?group=server`)).json;
    const kinds = r.events.map((e: any) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(['server_restart', 'server_crash', 'dep_down']));
    expect(r.events.find((e: any) => e.kind === 'server_restart').reason).toContain('Atualização');
    expect(r.events.find((e: any) => e.kind === 'server_restart').durationMs).toBe(30_000);
    expect(r.events.some((e: any) => e.kind === 'server_crash' && e.reason.includes('falhou X'))).toBe(true);
    expect(r.events.some((e: any) => e.kind === 'server_crash' && e.durationMs === 90_000)).toBe(true);
    expect(r.events.every((e: any) => e.global)).toBe(true);
    expect(r.health.length).toBeGreaterThanOrEqual(2);
    expect(r.diagnosis.some((d: any) => d.title.includes('caiu'))).toBe(true);
  });

  it('look da mesa: Dono e Admin mudam o de qualquer mesa ocupada; mesa livre não tem', async () => {
    const adm = await Rt.join(srv.url, admin.http, slug);
    const desk = mapDesks(map).find((d) => !d.props?.partner)!;
    const free = mapDesks(map).find((d) => d.id !== desk.id && !d.props?.partner)!;
    const lookOf = (desks: any[], id = desk.id) => desks.find((x: any) => x.id === id)?.look ?? null;
    const setup = DESK_SETUPS.map((x) => x.id).find((id) => id !== objSetup(desk)!.id)!;
    adm.send('desk:look', { deskId: desk.id, setup, color: 'walnut' });
    expect(lookOf(await b.next('desks', (d) => lookOf(d)?.setup === setup))).toEqual({ setup, color: 'walnut' });
    adm.send('desk:look', { deskId: free.id, setup });
    expect((await adm.next('notice', (d) => d.code === 'desk_look_invalid')).code).toBe('desk_look_invalid');
    adm.send('desk:look', { deskId: desk.id, reset: true });
    expect(lookOf(await b.next('desks', (d) => d.some((x: any) => x.id === desk.id) && !lookOf(d)))).toBeNull();
    await adm.leave();
  });

  it('Mapmaker: mapa inválido é recusado; publicar recarrega todos; versões e restauração', async () => {
    const cur = (await admin.http.get(`/api/offices/${officeId}/map`)).json;
    const broken = JSON.parse(JSON.stringify(cur.map));
    broken.spawns = [];
    expect((await admin.http.post(`/api/offices/${officeId}/map`, { map: broken })).status).toBe(400);
    expect((await ana.http.post(`/api/offices/${officeId}/map`, { map: cur.map })).status).toBe(403);
    // cor por objeto: uma variante que não existe no tipo é recusada (ao validar e ao publicar)
    const badColor = JSON.parse(JSON.stringify(cur.map));
    badColor.objects.push({ id: 'obj_chair_bad', type: 'chair', x: 4, y: map.meta!.gen!.corridorY + 1, color: 'arco-iris' });
    const badCheck = (await admin.http.post(`/api/offices/${officeId}/map/validate`, { map: badColor })).json;
    expect(badCheck.ok).toBe(false);
    expect(badCheck.errors[0]).toContain('cor desconhecida');
    expect((await admin.http.post(`/api/offices/${officeId}/map`, { map: badColor })).status).toBe(400);
    // setup da mesa (visual v2): idem, e só mesas de trabalho aceitam
    const badSetup = JSON.parse(JSON.stringify(cur.map));
    mapDesks(badSetup)[0].setup = 'tres-monitores';
    const setupCheck = (await admin.http.post(`/api/offices/${officeId}/map/validate`, { map: badSetup })).json;
    expect(setupCheck.ok).toBe(false);
    expect(setupCheck.errors[0]).toContain('setup desconhecido');
    expect((await admin.http.post(`/api/offices/${officeId}/map`, { map: badSetup })).status).toBe(400);
    const edited = JSON.parse(JSON.stringify(cur.map));
    const setupDesk = mapDesks(edited)[0];
    setupDesk.setup = 'gamer';
    setupDesk.color = 'walnut';
    edited.objects.push({ id: 'obj_tv_extra', type: 'tv', x: 2, y: map.meta!.gen!.corridorY + 1, props: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } });
    edited.objects.push({ id: 'obj_chair_blue', type: 'chair', x: 4, y: map.meta!.gen!.corridorY + 1, color: 'blue' });
    const pub = await admin.http.post(`/api/offices/${officeId}/map`, { map: edited, note: 'TV no corredor' });
    expect(pub.status).toBe(200);
    const msg = await a.next('map');
    expect(msg.map.objects.some((o: any) => o.id === 'obj_tv_extra')).toBe(true);
    expect(msg.map.objects.find((o: any) => o.id === 'obj_chair_blue').color).toBe('blue');
    expect(msg.map.objects.find((o: any) => o.id === setupDesk.id)).toMatchObject({ setup: 'gamer', color: 'walnut' });
    // o servidor não inventa nem tira cor ou setup: sai como foi enviado (o gerador já sorteia setups e cor de cadeira por sala)
    const withKey = (objs: any[], key: string) => objs.filter((o) => key in o).map((o) => `${o.id}:${o[key]}`);
    expect(withKey(msg.map.objects, 'color')).toEqual(withKey(edited.objects, 'color'));
    expect(withKey(msg.map.objects, 'setup')).toEqual(withKey(edited.objects, 'setup'));
    expect(withKey(msg.map.objects, 'color')).toContain('obj_chair_blue:blue');
    const versions = (await admin.http.get(`/api/offices/${officeId}/map/versions`)).json;
    expect(versions[0]).toMatchObject({ note: 'TV no corredor', published: true, authorName: 'Gestora' });
    expect(versions.length).toBe(2);
    const restore = await admin.http.post(`/api/offices/${officeId}/map/versions/${versions[1].id}/restore`);
    expect(restore.status).toBe(200);
    expect((await a.next('map')).map.objects.some((o: any) => o.id === 'obj_tv_extra')).toBe(false);
    expect((await admin.http.get(`/api/offices/${officeId}/map/tiled`)).json.tilewidth).toBe(32);
  });

  it('expansão: sugerida por planejamento, só acontece com aprovação e mantém as mesas', async () => {
    let st = (await admin.http.get(`/api/offices/${officeId}/expansion`)).json;
    expect(st).toMatchObject({ capacity: 14, used: 1, suggested: false });
    await admin.http.patch(`/api/offices/${officeId}`, { plannedHeadcount: 20 });
    st = (await admin.http.get(`/api/offices/${officeId}/expansion`)).json;
    expect(st).toMatchObject({ suggested: true, reason: 'planned', extra: 6 });
    const prev = (await admin.http.post(`/api/offices/${officeId}/expansion/preview`, { extra: st.extra })).json;
    expect(prev.addedDesks).toBe(6);
    expect((await admin.http.get(`/api/offices/${officeId}/expansion`)).json.capacity).toBe(14); // pré-visualizar não muda nada
    expect((await ana.http.post(`/api/offices/${officeId}/expansion/approve`, { extra: 6 })).status).toBe(403);
    const ok = await admin.http.post(`/api/offices/${officeId}/expansion/approve`, { extra: st.extra });
    expect(ok.json.addedDesks).toBe(6);
    const msg = await a.next('map');
    expect(msg.map.width).toBeGreaterThan(map.width);
    st = (await admin.http.get(`/api/offices/${officeId}/expansion`)).json;
    expect(st).toMatchObject({ capacity: 20, used: 1, suggested: false });
    const manual = await admin.http.post(`/api/offices/${officeId}/expansion/approve`, { extra: 6, mode: 'manual' });
    expect(manual.json.addedDesks).toBe(0);
    await a.next('map');
  });

  it('remover funcionário libera a mesa, guarda a decoração, devolve o setup inicial e derruba a sessão', async () => {
    // a mesa da Ana com cor e setup próprios
    a.send('desk:look', { color: 'white' });
    const anaDesk = (await b.next('desks', (d) => d.some((x: any) => x.userId === ana.id && x.look?.color === 'white'))).find((x: any) => x.userId === ana.id).id;
    const desksBefore = (await admin.http.get(`/api/offices/${officeId}/desks`)).json;
    expect(desksBefore.filter((d: any) => d.userId === ana.id)).toHaveLength(1);
    expect(desksBefore.find((d: any) => d.id === anaDesk).look).toEqual({ color: 'white' });
    expect((await admin.http.del(`/api/users/${ana.id}`)).status).toBe(200);
    expect((await a.next('kick')).reason).toBe('removed');
    const desksAfter = (await admin.http.get(`/api/offices/${officeId}/desks`)).json;
    expect(desksAfter.length).toBe(desksBefore.length);
    expect(desksAfter.every((d: any) => d.userId !== ana.id)).toBe(true);
    // volta ao setup e à cor do mapa publicado, no banco e para quem está online
    expect(desksAfter.find((d: any) => d.id === anaDesk).look).toBeUndefined();
    expect((await b.next('desks', (d) => d.find((x: any) => x.id === anaDesk)?.userId === null)).find((x: any) => x.id === anaDesk).look).toBeUndefined();
    const lost = (await admin.http.get(`/api/offices/${officeId}/lost-found`)).json;
    expect(lost[0]).toMatchObject({ formerOwner: 'Ana' });
    expect(lost[0].items[0].type).toBe('plant_small');
    expect((await ana.http.get('/api/auth/me')).status).toBe(401);
    expect((await admin.http.del(`/api/users/${admin.id}`)).status).toBe(400);
  });

  it('atualizações e auditoria', async () => {
    expect((await admin.http.patch('/api/admin/settings/global', { autoUpdateOnOpen: false })).json.autoUpdateOnOpen).toBe(false);
    expect((await new Http(srv.url).get('/api/version')).json.autoUpdateOnOpen).toBe(false);
    expect((await admin.http.patch('/api/admin/settings/global', { autoUpdateServer: true })).status).toBe(403);
    b.clear();
    expect((await admin.http.post('/api/admin/update/clients')).json).toMatchObject({ ok: true, seconds: 30 });
    expect((await b.next('forceUpdate')).seconds).toBe(30);
    const log = (await owner.http.get('/api/audit')).json.map((l: any) => l.action);
    for (const action of ['setup.owners', 'office.create', 'user.create', 'invite.create', 'invite.revoke', 'map.publish', 'office.expand', 'user.delete', 'clients.force_update']) {
      expect(log, action).toContain(action);
    }
    // SMTP: a senha nunca volta para o cliente
    await owner.http.put('/api/admin/settings/smtp', { host: 'smtp.exemplo.com', port: 587, secure: false, user: 'u', pass: 'segredo-smtp', from: 'Office <no-reply@exemplo.com>' });
    const s = (await owner.http.get('/api/admin/settings')).json;
    expect(s.smtp.pass).toBe('********');
    expect(JSON.stringify(s)).not.toContain('segredo-smtp');
    await b.leave();
  });

  it('Dono exclui o escritório', async () => {
    expect((await owner.http.del(`/api/offices/${officeId}`)).status).toBe(200);
    expect((await owner.http.get('/api/offices')).json).toEqual([]);
  });
});
