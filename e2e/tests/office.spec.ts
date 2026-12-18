// SPDX-License-Identifier: AGPL-3.0-only
import { execSync } from 'node:child_process';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { game, myId, online, peerIds, send, smtpSink, totp } from './helpers';

const LIVEKIT = process.env.E2E_LIVEKIT === '1';
/** Com o LiveKit Egress no ar: grava de verdade o áudio da reunião. */
const EGRESS = LIVEKIT && process.env.E2E_EGRESS === '1';
/** Com o Whisper no ar e um arquivo de fala no microfone falso: confere a transcrição. */
const WHISPER = EGRESS && process.env.E2E_WHISPER === '1';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

test.describe.configure({ mode: 'serial' });

let ownerCtx: BrowserContext;
let empCtx: BrowserContext;
let guestCtx: BrowserContext;
let owner: Page;
let emp: Page;
let guest: Page;
let officeId = '';
let slug = '';
let guestInviteId = '';
let ownerId = '';
let empId = '';

test.beforeAll(async ({ browser }) => {
  ownerCtx = await browser.newContext();
  empCtx = await browser.newContext();
  guestCtx = await browser.newContext();
  owner = await ownerCtx.newPage();
  emp = await empCtx.newPage();
  guest = await guestCtx.newPage();
  // avisos e erros do navegador aparecem no log do teste (ajuda a diagnosticar falhas de mídia no CI)
  for (const [name, page] of [['dono', owner], ['func', emp], ['conv', guest]] as const) {
    page.on('console', (m) => {
      if (m.type() === 'warning' || m.type() === 'error') console.log(`[${name}] ${m.type()}: ${m.text().slice(0, 400)}`);
    });
    page.on('pageerror', (e) => console.log(`[${name}] pageerror: ${String(e).slice(0, 400)}`));
  }
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  if (info.status === info.expectedStatus) return;
  for (const [name, page] of [['dono', owner], ['func', emp], ['conv', guest]] as const) {
    const st = await page
      .evaluate(() => {
        const oi = (window as any).__oi;
        if (!oi) return null;
        const av = oi.av.getState();
        const g = oi.game.getState();
        return { phase: g.phase, view: g.av, conn: av.conn, room: av.room, mic: av.mic, cam: av.cam, blocked: av.blocked, peers: av.peers.map((p: any) => ({ id: p.id, live: p.live, mic: p.mic, cam: Boolean(p.cam) })) };
      })
      .catch(() => null);
    console.log(`[${name}] estado na falha: ${JSON.stringify(st)}`);
  }
});

test.afterAll(async () => {
  await ownerCtx?.close();
  await empCtx?.close();
  await guestCtx?.close();
});

async function api(page: Page, method: 'get' | 'post' | 'patch' | 'delete', url: string, data?: unknown) {
  const res = await page.request[method](url, data === undefined ? undefined : { data });
  expect(res.ok(), `${method.toUpperCase()} ${url} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.json();
}

test('configuração inicial cria os dois Donos e exige 2FA', async () => {
  await owner.goto('/');
  await expect(owner).toHaveURL(/\/setup/);
  const inputs = owner.locator('form input:not([type=checkbox])');
  await inputs.nth(0).fill('e2e-setup-token');
  await inputs.nth(1).fill('Marcelo');
  await inputs.nth(2).fill('marcelo');
  await inputs.nth(3).fill('senha-do-dono-1');
  await inputs.nth(4).fill('Sócio');
  await inputs.nth(5).fill('socio');
  await inputs.nth(6).fill('senha-do-dono-2');
  await owner.getByRole('button', { name: 'Criar contas e continuar' }).click();

  // 2FA obrigatório para Dono
  const secret = (await owner.getByTestId('totp-secret').innerText()).trim();
  await owner.locator('input[name=code]').fill(totp(secret));
  await owner.getByRole('button', { name: 'Ativar' }).click();
  await expect(owner.getByTestId('recovery-codes')).toBeVisible();
  await owner.getByRole('button', { name: 'Já guardei, continuar' }).click();

  // aviso de transparência
  await owner.getByRole('button', { name: 'Entendi' }).click();
  await expect(owner.getByRole('heading', { name: 'Seus escritórios' })).toBeVisible();

  // a tela de configuração se desativa
  const res = await owner.request.post('/api/setup', { data: { token: 'e2e-setup-token', owners: [{ username: 'intruso', displayName: 'Intruso', password: 'senha-qualquer-1' }] } });
  expect(res.ok()).toBeFalsy();
});

test('assistente cria um escritório pronto (1 a 10, dois sócios na mesma sala)', async () => {
  await owner.goto('/admin/escritorios');
  await owner.getByTestId('new-office').click();
  await owner.locator('input[name=officeName]').fill('Impera');
  await owner.getByTestId('size-small').click();
  await owner.locator('input[name=partners]').fill('2');
  await expect(owner.getByTestId('map-preview')).toBeVisible();
  await owner.getByTestId('wiz-create').click();
  await expect(owner.getByRole('button', { name: 'Entrar no escritório' })).toBeVisible();

  const offices = await api(owner, 'get', '/api/offices');
  expect(offices).toHaveLength(1);
  officeId = offices[0].id;
  slug = offices[0].slug;
  expect(offices[0].deskCapacity).toBeGreaterThanOrEqual(12); // 10 funcionários + 2 sócios
});

test('funcionário entra com conta criada pelo ADM, troca a senha e ativa o acesso pelo link', async () => {
  await api(owner, 'post', '/api/users', { username: 'ana', displayName: 'Ana Lima', password: 'temporaria-123', role: 'EMPLOYEE', officeIds: [officeId] });
  const invite = await api(owner, 'post', `/api/offices/${officeId}/invites`, { kind: 'EMPLOYEE' });

  // sem abrir o link, o escritório aparece bloqueado
  await emp.goto('/login');
  await emp.locator('input[name=username]').fill('ana');
  await emp.locator('input[name=password]').fill('temporaria-123');
  await emp.getByRole('button', { name: 'Entrar', exact: true }).click();
  await emp.locator('input[name=current]').fill('temporaria-123');
  await emp.locator('input[name=next]').fill('senha-nova-da-ana');
  await emp.locator('input[name=again]').fill('senha-nova-da-ana');
  await emp.getByRole('button', { name: 'Salvar e continuar' }).click();
  await emp.getByRole('button', { name: 'Entendi' }).click();
  await expect(emp.getByText('Para entrar pela primeira vez, abra o link de convite')).toBeVisible();
  const blocked = await emp.request.post(`/api/offices/${slug}/enter`);
  expect(blocked.status()).toBe(403);

  await emp.goto(new URL(invite.url).pathname);
  await online(emp);
  empId = await myId(emp);
});

test('Dono entra no escritório e os dois se veem no mapa', async () => {
  await owner.goto(`/o/${slug}`);
  await online(owner);
  ownerId = await myId(owner);
  await expect.poll(() => game(owner, 'Object.keys(g.players).length')).toBe(2);
  await expect.poll(() => game(emp, 'Object.keys(g.players).length')).toBe(2);
  await expect(owner.getByTestId('office-name')).toHaveText('Impera');
});

test('movimento com o teclado é validado pelo servidor e chega ao outro cliente', async () => {
  const before = await game<{ x: number; y: number }>(owner, '({ x: g.players[g.meId].x, y: g.players[g.meId].y })');
  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp']) {
    await owner.keyboard.down(key);
    await owner.waitForTimeout(450);
    await owner.keyboard.up(key);
  }
  await owner.keyboard.down('ArrowRight');
  await owner.waitForTimeout(600);
  await owner.keyboard.up('ArrowRight');
  await owner.waitForTimeout(400);
  const after = await game<{ x: number; y: number }>(owner, '({ x: g.players[g.meId].x, y: g.players[g.meId].y })');
  expect(after.x !== before.x || after.y !== before.y).toBeTruthy();
  // o funcionário enxerga o Dono na mesma posição
  await expect.poll(() => game(emp, `({ x: g.players['${ownerId}'].x, y: g.players['${ownerId}'].y })`)).toEqual(after);
});

test('proximidade: perto conecta, longe desconecta', async () => {
  // longe: o Dono vai para a mesa mais distante do funcionário
  const far = await game<{ x: number; y: number }>(
    owner,
    `(() => { const e = g.players['${empId}']; const desks = g.map.objects.filter((o) => o.type === 'desk'); desks.sort((a, b) => Math.hypot(b.x - e.x, b.y - e.y) - Math.hypot(a.x - e.x, a.y - e.y)); return { x: desks[0].x, y: desks[0].y + 1 }; })()`,
  );
  await send(owner, 'teleport', far);
  await expect.poll(() => peerIds(owner)).not.toContain(empId);
  await expect.poll(() => peerIds(emp)).not.toContain(ownerId);

  // perto: vai até o funcionário
  await owner.evaluate((id) => (window as any).__oi.net.gotoPlayer(id), empId);
  await expect.poll(() => peerIds(owner)).toContain(empId);
  await expect.poll(() => peerIds(emp)).toContain(ownerId);

  if (LIVEKIT) {
    await expect.poll(() => game(owner, 'av.conn'), { timeout: 30_000 }).toBe('on');
    await expect.poll(() => game(emp, 'av.conn'), { timeout: 30_000 }).toBe('on');
    // entra mutado; ao ligar o microfone e a câmera, o outro lado recebe
    expect(await game(owner, 'av.mic')).toBe(false);
    await owner.getByTestId('btn-mic').click();
    await expect.poll(() => game(owner, 'av.mic'), { timeout: 30_000 }).toBe(true);
    await owner.getByTestId('btn-cam').click();
    await expect.poll(() => game(owner, 'av.cam'), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => game(emp, `av.peers.find((p) => p.id === '${ownerId}')?.mic === true`), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => game(emp, `Boolean(av.peers.find((p) => p.id === '${ownerId}')?.cam)`), { timeout: 30_000 }).toBe(true);
    await expect(emp.getByTestId(`tile-${ownerId}:cam`).locator('video')).toBeVisible();
  }
});

test('sala privada: quem está fora não participa; quem entra, sim', async () => {
  const room = await game<{ id: string; x: number; y: number }>(owner, `(() => { const a = g.map.areas.find((a) => a.kind === 'private' && a.meeting); const r = a.rects[0]; return { id: a.id, x: r.x + (r.w >> 1), y: r.y + (r.h >> 1) }; })()`);
  await send(owner, 'teleport', { x: room.x, y: room.y });
  await expect.poll(() => game(owner, 'g.players[g.meId].areaId')).toBe(room.id);
  await expect.poll(() => game(owner, 'g.av.room')).toBe(room.id);
  await expect.poll(() => peerIds(owner)).toEqual([]);
  await expect.poll(() => peerIds(emp)).not.toContain(ownerId);
  await expect(owner.getByTestId('area-badge')).toBeVisible();
  await expect(owner.getByTestId('notes-toggle')).toBeVisible();

  // o token de vídeo da sala só sai para quem está dentro dela
  const denied = await emp.request.post('/api/livekit/token', { data: { officeId, room: room.id } });
  expect(denied.status()).toBe(403);

  await send(emp, 'teleport', { x: room.x, y: room.y });
  await expect.poll(() => game(emp, 'g.av.room')).toBe(room.id);
  await expect.poll(() => peerIds(owner)).toEqual([empId]);
  await expect.poll(() => peerIds(emp)).toEqual([ownerId]);
  const allowed = await emp.request.post('/api/livekit/token', { data: { officeId, room: room.id } });
  expect(allowed.ok()).toBeTruthy();

  if (LIVEKIT) {
    await expect.poll(() => game(emp, 'av.conn'), { timeout: 30_000 }).toBe('on');
    await expect.poll(() => game(emp, `av.peers.find((p) => p.id === '${ownerId}')?.live === true`), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => game(emp, `av.peers.find((p) => p.id === '${ownerId}')?.mic === true`), { timeout: 30_000 }).toBe(true);
  }
});

test('notas de reunião: grava, transcreve, envia por e-mail e guarda no painel do ADM', async () => {
  // um servidor SMTP de mentira recebe o e-mail das notas
  const smtp = await smtpSink();
  try {
    await api(owner, 'put', '/api/admin/settings/smtp', { host: '127.0.0.1', port: smtp.port, secure: false, user: '', pass: '', from: 'Office Impera <notas@office-imp.test>' });
    await api(owner, 'patch', `/api/offices/${officeId}`, { settings: { notesRecipients: ['socios@office-imp.test'] } });

    // os dois estão na sala de reunião (teste anterior); com LiveKit, o microfone do Dono está aberto
    await owner.getByTestId('notes-toggle').click();
    await expect(owner.getByTestId('rec-indicator')).toBeVisible();
    await expect(emp.getByTestId('rec-indicator')).toBeVisible(); // todos na sala veem o aviso de gravação
    const [meeting] = await api(owner, 'get', `/api/offices/${officeId}/meetings`);
    expect(meeting.status).toBe('recording');

    if (EGRESS) {
      // a funcionária também abre o microfone: são duas pessoas falando ao mesmo tempo
      await emp.getByTestId('btn-mic').click();
      await expect.poll(() => game(emp, 'av.mic'), { timeout: 30_000 }).toBe(true);
      // o servidor acha as faixas de áudio e manda o Egress gravar (uma faixa por pessoa, sem vídeo)
      await expect.poll(async () => (await api(owner, 'get', `/api/meetings/${meeting.id}`)).tracks.length, { timeout: 60_000, intervals: [2000] }).toBe(2);
      await owner.waitForTimeout(WHISPER ? 26_000 : 10_000);
      try {
        console.log(`[notas] uso do Egress com 2 faixas: ${execSync('docker stats --no-stream --format "{{.Name}} cpu={{.CPUPerc}} mem={{.MemUsage}}"').toString().split('\n').filter((l) => /egress|livekit|whisper/.test(l)).join(' | ')}`);
      } catch {}
    } else await owner.waitForTimeout(1500);
    await owner.getByTestId('notes-toggle').click();
    await expect(emp.getByTestId('rec-indicator')).toBeHidden();

    // ao final: a nota fica salva no painel do ADM e segue por e-mail
    await expect.poll(async () => (await api(owner, 'get', `/api/meetings/${meeting.id}`)).meeting.status, { timeout: 170_000, intervals: [3000] }).toBe('done');
    const detail = await api(owner, 'get', `/api/meetings/${meeting.id}`);
    if (EGRESS) console.log(`[notas] ${JSON.stringify({ erro: detail.meeting.error, faixas: detail.tracks, email: detail.note?.emailError })}\n${detail.note?.transcript}`);
    expect(detail.note.transcript).toContain('## Transcrição');
    expect(detail.note.transcript).toContain('Marcelo');
    expect(detail.note.emailError).toBeNull();
    expect(detail.note.sentTo).toEqual(['socios@office-imp.test']);
    expect(smtp.mails).toHaveLength(1);
    expect(smtp.mails[0]).toMatch(/^To: socios@office-imp\.test/m);
    expect(smtp.mails[0]).toMatch(/filename="?notas-[a-z0-9-]+\.md/);

    if (EGRESS) {
      expect(detail.tracks.map((t: any) => t.subjectName).sort()).toEqual(['Ana Lima', 'Marcelo']);
      for (const t of detail.tracks) {
        expect(t.available, `áudio de ${t.subjectName}`).toBe(true);
        const audio = await owner.request.get(`/api/meetings/${meeting.id}/audio/${t.id}`);
        expect(audio.ok()).toBeTruthy();
        const bytes = await audio.body();
        expect(bytes.subarray(0, 4).toString('latin1')).toBe('OggS');
        expect(bytes.length).toBeGreaterThan(4000);
      }
      await emp.getByTestId('btn-mic').click();
      await expect.poll(() => game(emp, 'av.mic'), { timeout: 30_000 }).toBe(false);
    }
    // o microfone falso toca um discurso em inglês; o Whisper precisa reconhecer a fala
    if (WHISPER) expect(detail.note.transcript).toMatch(/country|americans|ask (not|what)/i);
  } finally {
    await api(owner, 'put', '/api/admin/settings/smtp', null).catch(() => {});
    await smtp.close();
  }
});

test('status: menu, atalhos e Não incomodar bloqueando a conexão', async () => {
  await emp.getByTestId('status-button').click();
  await expect(emp.getByTestId('status-menu')).toContainText('Ninguém poderá falar com você. Use esta opção quando estiver em outra ligação.');
  await emp.getByTestId('status-BUSY').click();
  await expect(emp.getByTestId('status-label')).toHaveText('Ocupado');
  await expect.poll(() => game(owner, `g.players['${empId}'].status`)).toBe('BUSY');
  await expect.poll(() => peerIds(owner)).toEqual([empId]); // ocupado ainda conecta

  await emp.keyboard.press(`${MOD}+u`);
  await expect(emp.getByTestId('status-label')).toHaveText('Não incomodar');
  await expect.poll(() => game(emp, 'g.av.room')).toBe('none');
  await expect.poll(() => peerIds(owner)).toEqual([]);
  if (LIVEKIT) await expect.poll(() => game(emp, 'av.conn')).toBe('off');

  await emp.keyboard.press(`${MOD}+o`);
  await expect(emp.getByTestId('status-label')).toHaveText('Disponível');
  await expect.poll(() => peerIds(owner)).toEqual([empId]);

  // "Ausente" só manual: escolhido no menu, fica até escolher outro status (mexer no mouse não tira)
  await emp.getByTestId('status-button').click();
  await emp.getByTestId('status-AWAY').click();
  await expect(emp.getByTestId('status-label')).toHaveText('Ausente');
  await expect.poll(() => game(owner, `g.players['${empId}'].away`)).toBe(true);
  await emp.mouse.move(300, 300);
  await emp.mouse.move(500, 400);
  await emp.keyboard.press('Shift');
  await emp.waitForTimeout(500);
  await expect(emp.getByTestId('status-label')).toHaveText('Ausente');
  await emp.keyboard.press(`${MOD}+o`);
  await expect(emp.getByTestId('status-label')).toHaveText('Disponível');
  await expect.poll(() => game(owner, `g.players['${empId}'].away`)).toBe(false);
});

test('aceno: pop-up no meio da tela e espera de 30 s para acenar de novo para a mesma pessoa', async () => {
  await owner.evaluate((id) => (window as any).__oi.net.wave(id), empId);
  const popup = emp.getByTestId('wave-popup');
  await expect(popup).toBeVisible();
  await expect(popup).toContainText('acenou para você');
  // no meio da tela
  const box = (await popup.boundingBox())!;
  const vp = emp.viewportSize()!;
  expect(Math.abs(box.x + box.width / 2 - vp.width / 2)).toBeLessThan(4);
  expect(Math.abs(box.y + box.height / 2 - vp.height / 2)).toBeLessThan(box.height);
  if (process.env.E2E_SHOTS) await emp.screenshot({ path: `${process.env.E2E_SHOTS}/aceno-popup.png` });

  // de novo em seguida: o servidor segura e quem acenou vê quanto falta
  await owner.evaluate((id) => (window as any).__oi.net.send('wave', { to: id }), empId);
  await expect(owner.getByText(/Espere \d+ s para acenar de novo/).first()).toBeVisible();
  await emp.waitForTimeout(400);
  await expect(emp.getByTestId('wave-popup')).toHaveCount(1);

  // a espera é por pessoa: quem recebeu acena de volta pelo próprio pop-up
  await emp.getByTestId('wave-back').click();
  await expect(emp.getByTestId('wave-popup')).toHaveCount(0);
  await expect(owner.getByTestId('wave-popup')).toBeVisible();
  await owner.getByTestId('wave-close').click();
  await expect(owner.getByTestId('wave-popup')).toHaveCount(0);
});

test('preferências: “Reduzir animações” liga e desliga e fica salva no navegador', async () => {
  // as Configurações abrem pelo menu "Mais opções", separadas em abas (a opção fica em "Escritório")
  await emp.getByRole('button', { name: 'Mais opções' }).click();
  await emp.getByTestId('open-settings').click();
  await expect(emp.getByTestId('settings-tab-audio')).toHaveAttribute('aria-selected', 'true');
  await emp.getByTestId('settings-tab-office').click();
  const toggle = emp.getByTestId('reduce-motion').getByRole('switch');
  const initial = (await toggle.getAttribute('aria-checked')) === 'true';
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', String(!initial));
  expect(await emp.evaluate(() => localStorage.getItem('oi-reduce-motion'))).toBe(initial ? '0' : '1');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', String(initial));
  expect(await emp.evaluate(() => localStorage.getItem('oi-reduce-motion'))).toBe(initial ? '1' : '0');
  await emp.evaluate(() => (window as any).__oi.game.setState({ modal: null }));
});

test('convidado entra só com o nome, vê o aviso e não entra em área da equipe', async () => {
  const inv = await api(owner, 'post', `/api/offices/${officeId}/invites`, { kind: 'GUEST', label: 'Cliente', expiresAt: Date.now() + 3600_000 });
  guestInviteId = inv.id;
  await guest.goto(new URL(inv.url).pathname);
  await guest.locator('input[name=displayName]').fill('Visitante');
  await guest.locator('input[name=agree]').check();
  await guest.getByRole('button', { name: 'Entrar no escritório' }).click();
  await online(guest);
  await expect.poll(() => game(owner, 'Object.keys(g.players).length')).toBe(3);
  expect(await game(guest, 'g.players[g.meId].role')).toBe('GUEST');

  // tenta se teletransportar para a Sala dos Sócios (somente equipe)
  const staff = await game<{ id: string; x: number; y: number } | null>(guest, `(() => { const a = g.map.areas.find((a) => a.staffOnly); if (!a) return null; const r = a.rects[0]; return { id: a.id, x: r.x + (r.w >> 1), y: r.y + (r.h >> 1) }; })()`);
  expect(staff).not.toBeNull();
  await send(guest, 'teleport', { x: staff!.x, y: staff!.y });
  await guest.waitForTimeout(800);
  expect(await game(guest, 'g.players[g.meId].areaId')).not.toBe(staff!.id);
});

test('chat para todos chega aos outros', async () => {
  await owner.getByTestId('btn-chat').click();
  await owner.getByRole('button', { name: 'Todos' }).click();
  await owner.getByTestId('chat-input').fill('Bom dia, equipe!');
  await owner.getByTestId('chat-input').press('Enter');
  await emp.getByTestId('btn-chat').click();
  await emp.getByRole('button', { name: 'Todos' }).click();
  await expect(emp.getByTestId('chat-list')).toContainText('Bom dia, equipe!');
  await expect.poll(() => game(guest, `g.chat.some((m) => m.text === 'Bom dia, equipe!')`)).toBe(true);
  await owner.getByTestId('btn-chat').click();
  await emp.getByTestId('btn-chat').click();
});

test('rádio: o canal aberto por um aparece para o outro com o mesmo ponto da música', async () => {
  await send(owner, 'music:open', { name: 'Lo-fi', url: 'https://music.youtube.com/watch?v=jfKfPfyJRdk', videoIds: [] });
  await expect.poll(() => game(emp, 'g.music.length')).toBe(1);
  const id = await game<string>(emp, 'g.music[0].id');
  await send(emp, 'music:join', { id });
  await expect(emp.getByTestId('radio-dock')).toBeVisible();
  await expect.poll(() => game(owner, 'g.music[0].listeners.length')).toBe(2);
  const a = await game(owner, '({ v: g.music[0].queue[g.music[0].index].videoId, p: g.music[0].position, u: g.music[0].updatedAt, playing: g.music[0].playing })');
  const b = await game(emp, '({ v: g.music[0].queue[g.music[0].index].videoId, p: g.music[0].position, u: g.music[0].updatedAt, playing: g.music[0].playing })');
  expect(a).toEqual(b);
  expect(a.v).toBe('jfKfPfyJRdk');
  await send(owner, 'music:control', { id, action: 'close' });
  await expect.poll(() => game(emp, 'g.music.length')).toBe(0);
});

test('Mapmaker: publicar uma mudança atualiza o mapa de quem está online', async () => {
  const rev = await game<number>(emp, 'g.mapRev');
  const spawn = await game<{ x: number; y: number }>(owner, 'g.map.spawns[0]');
  await owner.goto(`/o/${slug}?mapmaker=1`);
  await online(owner);
  await expect(owner.getByTestId('mapmaker')).toBeVisible();
  await owner.getByTestId('obj-rug').click();
  await owner.getByTestId('mm-canvas').click({ position: { x: spawn.x * 32 + 16, y: spawn.y * 32 + 16 } });
  await owner.getByTestId('mm-publish').click();
  await expect(owner.getByText('Mapa publicado.')).toBeVisible();
  await expect.poll(() => game<number>(emp, 'g.mapRev')).toBeGreaterThan(rev);
  await expect.poll(() => game(emp, `g.map.objects.some((o) => o.type === 'rug' && o.x === ${spawn.x} && o.y === ${spawn.y})`)).toBe(true);
});

test('Build Tool: a funcionária troca a cor de um objeto e o setup da mesa; “Deixar o posto” volta ao inicial', async () => {
  test.setTimeout(300_000);
  // uma mesa livre fora da sala dos sócios
  const deskId = await game<string>(emp, `g.desks.find((d) => !d.userId && !(g.baseMap.objects.find((o) => o.id === d.id).props || {}).partner).id`);
  await send(emp, 'desk:claim', { deskId });
  await expect.poll(() => game(emp, 'g.players[g.meId].deskId')).toBe(deskId);
  const look = (page: Page, map = 'map') => game<{ setup: string | null; color: string | null }>(page, `(() => { const o = g.${map}.objects.find((o) => o.id === '${deskId}'); return { setup: o.setup ?? null, color: o.color ?? null }; })()`);
  const initial = await look(owner);
  expect(await look(emp, 'baseMap')).toEqual(initial);
  // uma caneca dourada na mesa (o clique no mapa da Build Tool é coberto pelo teste do servidor)
  const desk = await game<{ x: number; y: number }>(emp, `g.baseMap.objects.find((o) => o.id === '${deskId}')`);
  await send(emp, 'decor:add', { type: 'mug', x: desk.x + 1, y: desk.y, color: 'gold' });
  const mug = `g.map.objects.find((o) => o.ownerDeskId === '${deskId}' && o.type === 'mug')`;
  await expect.poll(() => game(owner, `${mug}?.color ?? null`)).toBe('gold');

  // Minha mesa → Decorar (Build Tool)
  await emp.getByRole('button', { name: 'Mais opções' }).click();
  await emp.getByText('Minha mesa (recados e decoração)').click();
  await emp.getByRole('button', { name: 'Decorar (Build Tool)' }).click();
  await expect(emp.getByTestId('build-tool')).toBeVisible();

  // aba "Cor" de um objeto já posto: muda na hora, para todos
  await emp.getByTestId('build-mine-mug').click();
  await emp.getByTestId('build-color-color-black').click();
  await expect.poll(() => game(owner, `${mug}?.color ?? null`)).toBe('black');
  await expect(emp.getByTestId('build-color-current')).toContainText('Preta');

  // a própria mesa: setup e cor por cima do mapa publicado. O setup é uma configuração própria
  // (linha "Setup"), separada do modelo e da cor da mesa (1.15)
  const setup = initial.setup === 'laptop_ultrawide' ? 'laptop_tablet' : 'laptop_ultrawide';
  await emp.getByTestId('build-setup-row').click();
  await expect(emp.getByTestId('build-setup-group-gamer')).toBeVisible();
  await emp.getByTestId(`build-setup-${setup}`).click();
  await expect(emp.getByTestId('build-setup-current')).toContainText('Notebook +');
  await expect(emp.getByTestId('build-setup-row')).toContainText('Notebook +');
  await emp.getByTestId('build-desk').click();
  await expect(emp.getByTestId('build-setup')).toBeHidden();
  await emp.getByTestId('build-color-color-black').click();
  await expect.poll(() => look(owner)).toEqual({ setup, color: 'black' });
  // o mapa publicado não mudou
  expect(await look(owner, 'baseMap')).toEqual(initial);
  expect(await look(emp, 'baseMap')).toEqual(initial);

  // quem entra depois já vê a mesa personalizada
  await owner.goto(`/o/${slug}`);
  await online(owner);
  await expect.poll(() => look(owner)).toEqual({ setup, color: 'black' });

  // “Deixar o posto” (a Build Tool continua aberta): a mesa fica livre e volta ao setup e à cor iniciais, para todos
  await emp.getByTestId('leave-desk').click();
  await expect(emp.getByTestId('build-tool')).toBeHidden();
  await expect.poll(() => game(owner, `g.desks.find((d) => d.id === '${deskId}').userId`)).toBeNull();
  await expect.poll(() => look(owner)).toEqual(initial);
  await expect.poll(() => look(emp)).toEqual(initial);
  expect(await game(emp, 'g.players[g.meId].deskId')).toBeNull();
});

test('revogar o link desconecta o convidado na hora', async () => {
  await api(owner, 'post', `/api/offices/${officeId}/invites/${guestInviteId}/revoke`);
  await expect(guest.getByTestId('office-blocked')).toBeVisible();
  await expect.poll(() => game(emp, 'Object.keys(g.players).length')).toBe(2);
});

test('expansão: aprovar cria uma ala nova sem mexer no que existe', async () => {
  const before = await api(owner, 'get', `/api/offices/${officeId}/admin`);
  const mapBefore = await game<{ width: number; floor: number[]; walls: number[]; objects: { id: string; type: string; x: number; y: number }[]; areas: string[] }>(
    emp,
    '({ width: g.map.width, floor: g.map.layers.floor, walls: g.map.layers.walls, objects: g.map.objects.map((o) => ({ id: o.id, type: o.type, x: o.x, y: o.y })), areas: g.map.areas.map((a) => JSON.stringify(a)) })',
  );
  await owner.goto('/admin/escritorios');
  await owner.getByTestId('exp-extra').fill('12');
  await owner.getByTestId('exp-preview').click();
  await expect(owner.getByTestId('map-preview')).toBeVisible();
  await owner.getByTestId('exp-approve').click();
  await expect(owner.getByText('Nova ala criada.')).toBeVisible();
  const after = await api(owner, 'get', `/api/offices/${officeId}/admin`);
  expect(after.expansion.capacity).toBeGreaterThanOrEqual(before.expansion.capacity + 12);

  // Quem está online recebe o mapa novo, e tudo o que existia continua igual: piso dos cômodos,
  // paredes, móveis e áreas. Só muda o que era vazio e a parede leste, por onde o corredor continua.
  await expect.poll(() => game<number>(emp, 'g.map.width')).toBeGreaterThan(mapBefore.width);
  const same = await game<string>(
    emp,
    `(() => {
      const old = ${JSON.stringify(mapBefore)};
      const m = g.map;
      const w0 = old.width;
      for (let i = 0; i < old.floor.length; i++) {
        const x = i % w0;
        const y = (i / w0) | 0;
        if (x >= w0 - 1) continue;
        const j = y * m.width + x;
        if (old.floor[i] !== 0 && old.walls[i] === 0 && (m.layers.floor[j] !== old.floor[i] || m.layers.walls[j] !== 0)) return 'piso mudou em ' + x + ',' + y;
        if (old.walls[i] !== 0 && m.layers.walls[j] === 0) return 'parede sumiu em ' + x + ',' + y;
      }
      for (const o of old.objects) {
        const n = m.objects.find((n) => n.id === o.id);
        if (!n || n.x !== o.x || n.y !== o.y || n.type !== o.type) return 'objeto mudou: ' + o.id;
      }
      const areas = new Set(m.areas.map((a) => JSON.stringify(a)));
      for (const a of old.areas) if (!areas.has(a)) return 'área mudou';
      return 'ok';
    })()`,
  );
  expect(same).toBe('ok');
});

test('painel do ADM mostra horas, status e calls de todos, inclusive do Dono', async () => {
  await owner.goto('/admin/painel');
  const table = owner.getByTestId('analytics-table');
  await expect(table).toContainText('Ana Lima');
  await expect(table).toContainText('Marcelo');
  await expect(table).toContainText('Visitante');
  const data = await api(owner, 'get', `/api/offices/${officeId}/analytics`);
  const ana = data.rows.find((r: any) => r.name === 'Ana Lima');
  expect(ana.onlineMs).toBeGreaterThan(0);
  expect(ana.status.BUSY + ana.status.DND).toBeGreaterThan(0);
  expect(ana.callMs).toBeGreaterThan(0); // esteve na sala de reunião com o Dono
  expect(ana.callWith.some((c: any) => c.name === 'Marcelo')).toBe(true);
  // o menu lateral leva a cada página pelo endereço certo, sem empilhar caminhos
  await owner.getByRole('link', { name: /Atualizações/ }).click();
  await expect(owner).toHaveURL(/\/admin\/atualizacoes$/);
  await expect(owner.getByTestId('server-version')).toBeVisible();
  await owner.getByRole('link', { name: /Painel em tempo real/ }).click();
  await expect(owner).toHaveURL(/\/admin\/painel$/);
  await owner.goto('/admin/painel/qualquer/coisa');
  await expect(owner).toHaveURL(/\/admin\/painel$/);
  // funcionário não acessa o painel
  const denied = await emp.request.get(`/api/offices/${officeId}/analytics`);
  expect(denied.status()).toBe(403);
});

test('Painel do ADM dentro do escritório: abre por cima do mapa sem desconectar', async () => {
  await owner.goto(`/o/${slug}`);
  await online(owner);
  const id = await myId(owner);
  // marca a página: se o painel recarregar ou trocar de página, a marca some
  await owner.evaluate(() => ((window as any).__adminMark = 1));
  await owner.getByRole('button', { name: 'Mais opções' }).click();
  await owner.getByTestId('open-admin').click();
  const panel = owner.getByTestId('admin-embedded');
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('analytics-table')).toContainText('Ana Lima');
  // continua no escritório: mesma página, mesmo endereço, conectado, com a barra de mídia à vista
  await expect(owner).toHaveURL(new RegExp(`/o/${slug}$`));
  await expect(owner.locator('[data-testid=office][data-phase=online]')).toBeVisible();
  await expect(owner.getByTestId('btn-mic')).toBeVisible();
  await panel.getByRole('button', { name: /Atualizações/ }).click();
  await expect(panel.getByTestId('server-version')).toBeVisible();
  expect(await game(owner, 'g.meId')).toBe(id);
  expect(await owner.evaluate(() => (window as any).__adminMark)).toBe(1);
  await expect.poll(() => game(emp, `Boolean(g.players['${id}'])`)).toBe(true);
  // fechar volta ao mapa, sem reconectar
  await panel.getByTestId('admin-close').click();
  await expect(panel).toBeHidden();
  expect(await game(owner, 'g.meId')).toBe(id);
  expect(await owner.evaluate(() => (window as any).__adminMark)).toBe(1);
});

test('Painel do ADM: o Modo Mini e clicar fora não apagam o login de funcionário pela metade', async () => {
  await owner.goto(`/o/${slug}`);
  await online(owner);
  await owner.getByRole('button', { name: 'Mais opções' }).click();
  await owner.getByTestId('open-admin').click();
  const panel = owner.getByTestId('admin-embedded');
  await panel.getByRole('button', { name: /Pessoas/ }).click();
  await panel.getByTestId('new-user').click();
  const dialog = owner.getByRole('dialog', { name: 'Nova pessoa' });
  await dialog.locator('input[name=displayName]').fill('Carla Teste');
  await dialog.locator('input[name=username]').fill('carla.teste');
  // clicar fora da caixa (no fundo escuro) não fecha o formulário
  await owner.mouse.click(5, 5);
  await expect(dialog).toBeVisible();
  // entra e sai do Modo Mini: o painel só fica escondido, o que foi digitado continua lá
  // (Modo Mini dentro da própria página, como quando a janela flutuante não abre)
  await owner.evaluate(() => (window as any).__oi.game.setState({ mini: true }));
  await owner.waitForTimeout(800);
  await owner.evaluate(() => (window as any).__oi.game.setState({ miniExt: false }));
  await expect(panel).toBeHidden();
  await expect(panel).toBeAttached();
  await owner.evaluate(() => (window as any).__oi.game.setState({ mini: false }));
  await expect(panel).toBeVisible();
  await expect(dialog.locator('input[name=displayName]')).toHaveValue('Carla Teste');
  await expect(dialog.locator('input[name=username]')).toHaveValue('carla.teste');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog).toBeHidden();
  await panel.getByTestId('admin-close').click();
});

test('Painel do ADM → Sons: o som escolhido vale na hora, e levantar a mão toca para a conversa', async () => {
  await owner.goto(`/o/${slug}`);
  await online(owner);
  // o Dono vai para perto da funcionária (mesma conversa)
  const pos = await game<{ x: number; y: number }>(emp, '({ x: g.players[g.meId].x, y: g.players[g.meId].y })');
  await send(owner, 'teleport', pos);
  await expect.poll(() => peerIds(owner)).toContain(empId);

  await owner.getByRole('button', { name: 'Mais opções' }).click();
  await owner.getByTestId('open-admin').click();
  const panel = owner.getByTestId('admin-embedded');
  await panel.getByRole('button', { name: /Sons$/ }).click();
  // todos os eventos estão na lista
  for (const id of ['hand', 'wave', 'msgDm', 'screen', 'rec', 'join', 'door', 'netBack']) await expect(panel.getByTestId(`snd-row-${id}`)).toBeVisible();
  await expect(panel.getByTestId('snd-state')).toHaveText('Tudo salvo');
  if (process.env.E2E_SHOTS) await owner.screenshot({ path: `${process.env.E2E_SHOTS}/adm-sons-topo.png` });
  await panel.getByTestId('snd-style-hand').selectOption('palmas');
  await panel.getByTestId('snd-on-msgAll').getByRole('switch').click();
  await expect(panel.getByTestId('snd-state')).toHaveText('Alterações não salvas');
  if (process.env.E2E_SHOTS) await owner.screenshot({ path: `${process.env.E2E_SHOTS}/adm-sons.png` });
  await panel.getByTestId('snd-save').click();
  await expect(panel.getByTestId('snd-state')).toHaveText('Tudo salvo');
  // chega na hora para quem está no escritório
  await expect.poll(() => game(emp, 'g.office.settings.sounds.events.hand.sound')).toBe('palmas');
  await panel.getByTestId('admin-close').click();

  // levantar a mão toca para quem levantou e para quem está na conversa
  for (const p of [owner, emp]) await p.evaluate(() => ((window as any).__oiSoundLog = []));
  await emp.getByTestId('btn-hand').click();
  await expect.poll(() => owner.evaluate(() => (window as any).__oiSoundLog)).toContain('hand:palmas');
  await expect.poll(() => emp.evaluate(() => (window as any).__oiSoundLog)).toContain('hand:palmas');
  await emp.getByTestId('btn-hand').click();
  await expect.poll(() => game(owner, `g.players['${empId}'].hand`)).toBe(false);
  // chat geral desligado não toca; mensagem direta continua tocando
  await send(owner, 'chat', { scope: 'all', text: 'chat geral sem som' });
  await send(owner, 'chat', { scope: 'dm', to: empId, text: 'mensagem direta com som' });
  await expect.poll(() => emp.evaluate(() => (window as any).__oiSoundLog)).toContain('msgDm:plim');
  expect(await emp.evaluate(() => (window as any).__oiSoundLog)).not.toContain('msgAll:plim');

  // "Voltar ao padrão" e salvar
  await owner.getByRole('button', { name: 'Mais opções' }).click();
  await owner.getByTestId('open-admin').click();
  await panel.getByRole('button', { name: /Sons$/ }).click();
  await panel.getByTestId('snd-defaults').click();
  await panel.getByTestId('snd-save').click();
  await expect(panel.getByTestId('snd-state')).toHaveText('Tudo salvo');
  await expect.poll(() => game(emp, 'g.office.settings.sounds.events.hand.sound')).toBe('bloop');
  await panel.getByTestId('admin-close').click();
});

test('queda rápida de conexão: volta sozinho sem sair do escritório nem da call, e o painel registra', async () => {
  await owner.goto(`/o/${slug}`);
  await online(owner);
  const id = await myId(owner);
  await owner.evaluate(() => ((window as any).__dropMark = 1));
  // a marca "reconectando" pode durar menos que um intervalo da checagem: guarda se ela apareceu
  await emp.evaluate((pid) => {
    const w = window as any;
    w.__sawWeak = false;
    w.__unsubWeak?.();
    w.__unsubWeak = w.__oi.game.subscribe((s: any) => {
      if (s.players[pid]?.weak) w.__sawWeak = true;
    });
  }, id);
  // derruba a conexão do escritório sem aviso (como uma piscada no Wi-Fi)
  await owner.evaluate(() => (window as any).__oi.net.room.connection.close(4100));
  await expect(owner.getByTestId('link-weak')).toBeVisible();
  await expect(owner.locator('[data-testid=office][data-phase=online]')).toBeVisible();
  // os outros continuam vendo a pessoa, marcada como reconectando
  await expect.poll(() => emp.evaluate(() => (window as any).__sawWeak === true)).toBe(true);
  await emp.evaluate(() => (window as any).__unsubWeak?.());
  // volta sozinho para a mesma sessão, sem recarregar a página
  await expect(owner.getByTestId('link-weak')).toBeHidden({ timeout: 30_000 });
  await expect.poll(() => game(emp, `g.players['${id}']?.weak === false`)).toBe(true);
  expect(await game(owner, 'g.meId')).toBe(id);
  expect(await owner.evaluate(() => (window as any).__dropMark)).toBe(1);
  await send(owner, 'chat', { scope: 'all', text: 'voltei sem cair' });
  await expect.poll(() => game(emp, `g.chat.some((m) => m.text === 'voltei sem cair')`)).toBe(true);
  // o Painel do ADM → Conexão e quedas mostra a queda e a volta
  await owner.getByRole('button', { name: 'Mais opções' }).click();
  await owner.getByTestId('open-admin').click();
  const panel = owner.getByTestId('admin-embedded');
  await panel.getByRole('button', { name: /Conexão e quedas/ }).click();
  await expect(panel.getByTestId('net-page')).toBeVisible();
  await expect(panel.getByTestId('net-log')).toContainText('Reconectou sozinho, sem sair da call');
  await expect(panel.getByTestId('net-log')).toContainText('Conexão com o escritório caiu');
  await expect(panel.getByTestId('net-now')).toBeVisible();
  await panel.getByTestId('admin-close').click();
});

/** Espera o próximo e-mail com código para o endereço e devolve o código (o corpo vem em quoted-printable). */
async function mailedCode(mails: string[], to: string, already = 0): Promise<string> {
  const mine = () => mails.filter((m) => new RegExp(`^To: ${to.replace(/[.+]/g, '\\$&')}`, 'm').test(m) && /C=C3=B3digo: \d{6}/.test(m));
  await expect.poll(() => mine().length).toBe(already + 1);
  return mine()[already].match(/C=C3=B3digo: (\d{6})/)![1];
}

test('e-mail de recuperação nas Configurações, olho na senha e “Esqueci minha senha” do começo ao fim', async ({ browser }) => {
  const smtp = await smtpSink();
  const ctx = await browser.newContext();
  const other = await browser.newContext();
  try {
    await api(owner, 'put', '/api/admin/settings/smtp', { host: '127.0.0.1', port: smtp.port, secure: false, user: '', pass: '', from: 'Office Impera <conta@office-imp.test>' });
    await api(owner, 'post', '/api/users', { username: 'davi', displayName: 'Davi Reis', password: 'temporaria-123', role: 'EMPLOYEE', officeIds: [officeId] });
    const invite = await api(owner, 'post', `/api/offices/${officeId}/invites`, { kind: 'EMPLOYEE' });
    const davi = await ctx.newPage();
    await davi.goto(new URL(invite.url).pathname);

    // o olho mostra e esconde a senha, sem tirar o cursor do lugar
    const pw = davi.locator('input[name=password]');
    await davi.locator('input[name=username]').fill('davi');
    await pw.fill('temporaria-12');
    await expect(pw).toHaveAttribute('type', 'password');
    await davi.getByRole('button', { name: 'Mostrar senha' }).click();
    await expect(pw).toHaveAttribute('type', 'text');
    await expect(pw).toBeFocused();
    await davi.keyboard.type('3');
    await expect(pw).toHaveValue('temporaria-123');
    await davi.getByRole('button', { name: 'Ocultar senha' }).click();
    await expect(pw).toHaveAttribute('type', 'password');
    await davi.getByRole('button', { name: 'Entrar', exact: true }).click();
    await davi.locator('input[name=current]').fill('temporaria-123');
    await davi.locator('input[name=next]').fill('senha-do-davi');
    await davi.locator('input[name=again]').fill('senha-do-davi');
    await expect(davi.getByTestId('password-eye')).toHaveCount(3);
    await davi.getByRole('button', { name: 'Salvar e continuar' }).click();
    await davi.getByRole('button', { name: 'Entendi' }).click();
    await online(davi);

    // Configurações → Conta: o e-mail só vale depois do código
    await davi.evaluate(() => (window as any).__oi.game.setState({ modal: { kind: 'settings', tab: 'account' } }));
    const box = davi.getByTestId('recovery-email');
    await box.getByTestId('recovery-edit').click();
    await box.locator('input[name=recoveryEmail]').fill('davi@office-imp.test');
    await box.locator('input[name=currentPassword]').fill('senha-errada');
    await box.getByRole('button', { name: 'Enviar código' }).click();
    await expect(box).toContainText('Senha incorreta.');
    await box.locator('input[name=currentPassword]').fill('senha-do-davi');
    await box.getByRole('button', { name: 'Enviar código' }).click();
    await box.locator('input[name=emailCode]').fill(await mailedCode(smtp.mails, 'davi@office-imp.test'));
    await box.getByRole('button', { name: 'Confirmar e-mail' }).click();
    await expect(box).toContainText('da•••••@office-imp.test');
    await expect(box).toContainText('confirmado');

    // em outro computador: esqueceu a senha
    const page = await other.newPage();
    await page.goto('/login');
    await page.locator('input[name=username]').fill('davi');
    await page.getByTestId('forgot-link').click();
    await expect(page.locator('input[name=login]')).toHaveValue('davi');
    await page.getByRole('button', { name: 'Enviar código' }).click();
    const code = await mailedCode(smtp.mails, 'davi@office-imp.test', 1);
    await expect(page.getByTestId('forgot-resend')).toBeDisabled();
    await page.locator('input[name=emailCode]').fill(String((Number(code) + 1) % 1_000_000).padStart(6, '0'));
    await page.locator('input[name=next]').fill('senha-nova-do-davi');
    await page.locator('input[name=again]').fill('senha-nova-do-davi');
    await page.getByRole('button', { name: 'Salvar a senha nova' }).click();
    await expect(page.getByText('Código incorreto ou vencido')).toBeVisible();
    await page.locator('input[name=emailCode]').fill(code);
    await page.getByRole('button', { name: 'Salvar a senha nova' }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.locator('input[name=username]')).toHaveValue('davi');

    // quem estava dentro com a senha antiga sai na hora, e a senha nova entra
    await expect(davi.getByTestId('office-blocked')).toContainText('A senha desta conta foi redefinida');
    expect((await davi.request.get('/api/auth/me')).status()).toBe(401);
    await page.locator('input[name=password]').fill('senha-nova-do-davi');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.getByTestId(`enter-${slug}`)).toBeVisible();

    // conta que não existe: a mesma tela, sem denunciar nada, e nenhum e-mail
    const sent = smtp.mails.length;
    await page.request.post('/api/auth/logout');
    await page.goto('/esqueci-a-senha');
    await page.locator('input[name=login]').fill('nao.existe');
    await page.getByRole('button', { name: 'Enviar código' }).click();
    await expect(page.locator('input[name=emailCode]')).toBeVisible();
    await page.waitForTimeout(500);
    expect(smtp.mails.length).toBe(sent);
  } finally {
    await ctx.close();
    await other.close();
    await api(owner, 'put', '/api/admin/settings/smtp', null).catch(() => {});
    await smtp.close();
  }
});

test('“Atualizar todos agora” avisa quem está conectado', async () => {
  const r = await api(owner, 'post', '/api/admin/update/clients');
  expect(r.online).toBeGreaterThanOrEqual(1);
  await expect(emp.getByTestId('force-update')).toBeVisible();
});
