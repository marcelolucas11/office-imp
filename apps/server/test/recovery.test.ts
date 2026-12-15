// SPDX-License-Identifier: AGPL-3.0-only
// "Esqueci minha senha" e e-mail de recuperação: o caminho feliz e, principalmente, o que um
// invasor tentaria (descobrir contas, adivinhar, reaproveitar ou interceptar o código).
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, schema } from '../src/db';
import { resetAttempts } from '../src/lib/attempts';
import { totpCode } from '../src/lib/crypto';
import { CODES_PER_DAY, CODE_MAX_ATTEMPTS, maskEmail } from '../src/lib/email-codes';
import { isLocalMailHost, setMailTestMode, testOutbox, transportOptions } from '../src/lib/mailer';
import { Http, sleep, startTestServer, type TestServer } from './helpers';

let srv: TestServer;
let owner: Http;
let ownerTotp = '';
let admin: Http;
const ids: Record<string, string> = {};
const pw: Record<string, string> = {};

const codeIn = (m: { text: string }) => m.text.match(/Código: (\d{6})/)?.[1] ?? '';
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
let lastIp = 0;
/** Alguém novo, vindo de outro endereço de internet. */
const anon = () => new Http(srv.url, `203.0.113.${(++lastIp % 250) + 1}`);
/** O envio de "esqueci" acontece depois da resposta. */
async function mailTo(to: string, n = 1) {
  for (let i = 0; i < 100 && testOutbox.filter((m) => m.to[0] === to).length < n; i++) await sleep(10);
  const mails = testOutbox.filter((m) => m.to[0] === to);
  expect(mails).toHaveLength(n);
  return mails[n - 1];
}
async function login(username: string) {
  const h = anon();
  const r = await h.login(username, pw[username]);
  pw[username] = r.password;
  return h;
}
async function linkEmail(h: Http, username: string, email: string) {
  testOutbox.length = 0;
  const b = await h.post('/api/auth/email/begin', { email, password: pw[username] });
  expect(b.status, b.text).toBe(200);
  const code = codeIn(await mailTo(email));
  const c = await h.post('/api/auth/email/confirm', { requestId: b.json.requestId, code });
  expect(c.status, c.text).toBe(200);
  testOutbox.length = 0;
}
async function forgot(username: string, email: string) {
  testOutbox.length = 0;
  const h = anon();
  const r = await h.post('/api/auth/forgot', { login: username });
  expect(r.status, r.text).toBe(200);
  return { h, requestId: r.json.requestId as string, code: codeIn(await mailTo(email)) };
}

beforeAll(async () => {
  srv = await startTestServer();
  setMailTestMode(true);
  owner = anon();
  pw.marcelo = 'senha-forte-1';
  await owner.post('/api/setup', { token: 'token-de-teste', owners: [{ username: 'marcelo', displayName: 'Marcelo', password: pw.marcelo }] });
  ownerTotp = (await owner.login('marcelo', pw.marcelo)).totpSecret!;
  const office = await owner.post('/api/offices', { name: 'Impera', size: 'small', partners: 1, partnersShareRoom: false });
  for (const [username, role] of [['gestora', 'ADMIN'], ['ana', 'EMPLOYEE'], ['bia', 'EMPLOYEE'], ['caio', 'EMPLOYEE'], ['duda', 'EMPLOYEE']] as const) {
    pw[username] = `temporaria-${username}`;
    ids[username] = (await owner.post('/api/users', { username, displayName: username, password: pw[username], role, officeIds: [office.json.id] })).json.id;
  }
  admin = await login('gestora');
});
beforeEach(() => resetAttempts());
afterAll(async () => {
  await srv.close();
});

describe('e-mail de recuperação (Configurações → Conta)', () => {
  it('só vale depois do código; a senha é exigida e o código nunca aparece na resposta nem no banco', async () => {
    const h = await login('ana');
    expect((await h.get('/api/auth/me')).json).toMatchObject({ recoveryEmail: null, recoveryAvailable: true });
    expect((await anon().post('/api/auth/email/begin', { email: 'ana@exemplo.com', password: pw.ana })).status).toBe(401);
    expect((await h.post('/api/auth/email/begin', { email: 'ana@exemplo.com', password: 'errada' })).json.error).toBe('bad_password');
    expect((await h.post('/api/auth/email/begin', { email: 'isto não é e-mail', password: pw.ana })).status).toBe(400);
    expect((await h.post('/api/auth/email/begin', { email: 'a@x.com, b@x.com', password: pw.ana })).status).toBe(400);
    expect(testOutbox).toHaveLength(0);

    const b = await h.post('/api/auth/email/begin', { email: ' Ana@Exemplo.com ', password: pw.ana });
    const mail = await mailTo('ana@exemplo.com');
    const code = codeIn(mail);
    expect(code).toMatch(/^\d{6}$/);
    expect(Object.keys(b.json).sort()).toEqual(['expiresInSeconds', 'requestId']);
    expect(b.text).not.toContain(code);
    // nem no assunto (aparece na tela bloqueada do celular), nem no trecho de prévia
    expect(mail.subject).not.toContain(code);
    expect(mail.html!.slice(0, mail.html!.indexOf('</div>'))).not.toContain(code);
    // no banco: nem código, nem requestId, nem endereço legíveis
    const dump = JSON.stringify([await db().select().from(schema.emailCodes), await db().select().from(schema.users)]);
    for (const secret of [code, b.json.requestId, 'ana@exemplo.com']) expect(dump).not.toContain(`"${secret}"`);
    expect(dump.toLowerCase()).not.toContain('ana@exemplo.com');

    expect((await h.get('/api/auth/me')).json.recoveryEmail).toBeNull();
    expect((await h.post('/api/auth/email/confirm', { requestId: b.json.requestId, code: wrong(code) })).json.error).toBe('bad_code');
    // outra pessoa logada não confirma no lugar dela
    const bia = await login('bia');
    expect((await bia.post('/api/auth/email/confirm', { requestId: b.json.requestId, code })).json.error).toBe('bad_code');
    const ok = await h.post('/api/auth/email/confirm', { requestId: b.json.requestId, code: `${code.slice(0, 3)} ${code.slice(3)}` });
    expect(ok.json.recoveryEmail.masked).toBe('an•••••@exemplo.com');
    expect((await h.get('/api/auth/me')).json.recoveryEmail.masked).toBe('an•••••@exemplo.com');
  });

  it('o mesmo e-mail não fica em duas contas, e só quem recebeu o código descobre isso', async () => {
    const h = await login('bia');
    testOutbox.length = 0;
    const b = await h.post('/api/auth/email/begin', { email: 'ana@exemplo.com', password: pw.bia });
    expect(b.status).toBe(200);
    const r = await h.post('/api/auth/email/confirm', { requestId: b.json.requestId, code: codeIn(await mailTo('ana@exemplo.com')) });
    expect(r.json.error).toBe('email_taken');
    expect((await h.get('/api/auth/me')).json.recoveryEmail).toBeNull();
  });

  it('trocar e remover avisam o endereço antigo; remover pede a senha', async () => {
    const h = await login('bia');
    await linkEmail(h, 'bia', 'bia@exemplo.com');
    await linkEmailKeepOutbox(h, 'bia', 'bia.nova@exemplo.com');
    expect((await mailTo('bia@exemplo.com')).subject).toContain('trocado');
    expect((await h.post('/api/auth/email/remove', { password: 'errada' })).status).toBe(403);
    expect((await h.post('/api/auth/email/remove', { password: pw.bia })).status).toBe(200);
    expect((await h.get('/api/auth/me')).json.recoveryEmail).toBeNull();
    expect(testOutbox.at(-1)).toMatchObject({ to: ['bia.nova@exemplo.com'] });
    expect(testOutbox.at(-1)!.subject).toContain('removido');
  });

  async function linkEmailKeepOutbox(h: Http, username: string, email: string) {
    const b = await h.post('/api/auth/email/begin', { email, password: pw[username] });
    expect((await h.post('/api/auth/email/confirm', { requestId: b.json.requestId, code: codeIn(await mailTo(email)) })).status).toBe(200);
  }

  it('senha errada demais bloqueia (uma sessão aberta não serve para adivinhar a senha)', async () => {
    const h = await login('bia');
    for (let i = 0; i < 5; i++) expect((await h.post('/api/auth/email/begin', { email: 'x@exemplo.com', password: 'errada' })).status).toBe(403);
    expect((await h.post('/api/auth/email/begin', { email: 'x@exemplo.com', password: pw.bia })).status).toBe(429);
  });

  it('a administração vê só o e-mail mascarado e pode remover, nunca cadastrar', async () => {
    const list = (await admin.get('/api/users')).json;
    expect(list.find((u: any) => u.username === 'ana').recoveryEmail).toBe('an•••••@exemplo.com');
    expect(JSON.stringify(list)).not.toContain('ana@exemplo.com');
    const c = await login('caio');
    await linkEmail(c, 'caio', 'caio@exemplo.com');
    expect((await admin.patch(`/api/users/${ids.caio}`, { removeEmail: true })).status).toBe(200);
    expect((await c.get('/api/auth/me')).json.recoveryEmail).toBeNull();
    await admin.patch(`/api/users/${ids.caio}`, { email: 'admin@exemplo.com', recoveryEmail: 'admin@exemplo.com' });
    expect((await c.get('/api/auth/me')).json.recoveryEmail).toBeNull();
  });
});

describe('esqueci minha senha', () => {
  it('a resposta é igual para conta com e-mail, sem e-mail e inexistente', async () => {
    testOutbox.length = 0;
    const h = anon();
    const answers = [];
    for (const login of ['ana', 'bia', 'nao.existe', 'ninguem@exemplo.com']) answers.push(await h.post('/api/auth/forgot', { login }));
    for (const r of answers) {
      expect(r.status).toBe(200);
      expect(r.json).toEqual({ requestId: expect.stringMatching(/^[\w-]{43}$/), expiresInSeconds: 600 });
    }
    const mail = await mailTo('ana@exemplo.com');
    expect(testOutbox).toHaveLength(1);
    for (const r of answers) expect(r.text).not.toContain(codeIn(mail));
    // errar o código também responde igual, inclusive depois do limite de tentativas
    for (const r of answers) {
      const seen = new Set<string>();
      for (let i = 0; i < CODE_MAX_ATTEMPTS + 1; i++) {
        const x = await h.post('/api/auth/reset', { requestId: r.json.requestId, code: wrong(codeIn(mail)), password: 'nova-senha-qualquer' });
        seen.add(`${x.status} ${x.text}`);
      }
      expect([...seen]).toHaveLength(1);
      expect([...seen][0]).toContain('bad_code');
    }
  });

  it('troca a senha, derruba as sessões antigas, avisa por e-mail e o código não serve de novo', async () => {
    const open = await login('ana');
    // esqueceu mesmo: errou até bloquear o login
    const home = anon();
    for (let i = 0; i < 5; i++) await home.post('/api/auth/login', { username: 'ana', password: 'nao-lembro' });
    expect((await home.post('/api/auth/login', { username: 'ana', password: pw.ana })).status).toBe(429);

    const f = await forgot('ANA@exemplo.com', 'ana@exemplo.com'); // também aceita o e-mail no lugar do usuário
    const old = pw.ana;
    expect((await f.h.post('/api/auth/reset', { requestId: f.requestId, code: f.code, password: 'curta' })).status).toBe(400);
    const r = await f.h.post('/api/auth/reset', { requestId: f.requestId, code: f.code, password: 'senha-nova-da-ana' });
    expect(r.json).toEqual({ ok: true, username: 'ana' });
    expect(f.h.cookie).toBe(''); // não entra sozinho: passa pelo login
    pw.ana = 'senha-nova-da-ana';
    expect((await open.get('/api/auth/me')).status).toBe(401);
    expect((await anon().post('/api/auth/login', { username: 'ana', password: old })).status).toBe(401);
    expect((await home.post('/api/auth/login', { username: 'ana', password: pw.ana })).status).toBe(200); // e o bloqueio caiu
    expect((await mailTo('ana@exemplo.com', 2)).subject).toContain('A sua senha foi redefinida');
    expect((await f.h.post('/api/auth/reset', { requestId: f.requestId, code: f.code, password: 'outra-senha-123' })).json.error).toBe('bad_code');
  });

  it('o código sozinho não serve: precisa do pedido feito no mesmo navegador', async () => {
    const mine = await forgot('ana', 'ana@exemplo.com');
    const other = await anon().post('/api/auth/forgot', { login: 'ana' });
    expect((await anon().post('/api/auth/reset', { requestId: other.json.requestId, code: mine.code, password: 'invasor-123' })).json.error).toBe('bad_code');
    expect((await anon().post('/api/auth/reset', { requestId: 'x'.repeat(43), code: mine.code, password: 'invasor-123' })).json.error).toBe('bad_code');
  });

  it('cinco erros matam o código, mesmo com muitos palpites ao mesmo tempo, de vários lugares', async () => {
    const f = await forgot('ana', 'ana@exemplo.com');
    const guesses = await Promise.all(Array.from({ length: 25 }, () => anon().post('/api/auth/reset', { requestId: f.requestId, code: wrong(f.code), password: 'invasor-123' })));
    expect(guesses.every((g) => g.json.error === 'bad_code')).toBe(true);
    const rows = await db().select().from(schema.emailCodes).where(eq(schema.emailCodes.userId, ids.ana));
    expect(Math.max(...rows.map((x) => x.attempts))).toBe(CODE_MAX_ATTEMPTS);
    expect((await f.h.post('/api/auth/reset', { requestId: f.requestId, code: f.code, password: 'invasor-123' })).status).not.toBe(200);
    expect((await anon().post('/api/auth/login', { username: 'ana', password: pw.ana })).status).toBe(200);
  });

  it('dois envios do código certo ao mesmo tempo: só um vale', async () => {
    const c = await login('duda');
    await linkEmail(c, 'duda', 'duda@exemplo.com');
    const f = await forgot('duda', 'duda@exemplo.com');
    const r = await Promise.all(['primeira-senha', 'segunda-senha', 'terceira-senha'].map((password) => anon().post('/api/auth/reset', { requestId: f.requestId, code: f.code, password })));
    expect(r.filter((x) => x.status === 200)).toHaveLength(1);
  });

  it('código vencido, de outra finalidade ou de antes da troca de senha não vale', async () => {
    const h = await login('caio');
    await linkEmail(h, 'caio', 'caio@exemplo.com');
    const late = await forgot('caio', 'caio@exemplo.com');
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 10 * 60_000 + 1);
    expect((await late.h.post('/api/auth/reset', { requestId: late.requestId, code: late.code, password: 'invasor-123' })).json.error).toBe('bad_code');
    clock.mockRestore();

    // código de confirmar e-mail não redefine senha
    testOutbox.length = 0;
    const v = await h.post('/api/auth/email/begin', { email: 'caio2@exemplo.com', password: pw.caio });
    const vcode = codeIn(await mailTo('caio2@exemplo.com'));
    expect((await anon().post('/api/auth/reset', { requestId: v.json.requestId, code: vcode, password: 'invasor-123' })).json.error).toBe('bad_code');

    // a administração redefiniu a senha (ou a pessoa trocou) depois do pedido: o código pendente cai
    const pending = await forgot('caio', 'caio@exemplo.com');
    await admin.patch(`/api/users/${ids.caio}`, { password: 'temporaria-do-adm' });
    expect((await pending.h.post('/api/auth/reset', { requestId: pending.requestId, code: pending.code, password: 'invasor-123' })).json.error).toBe('bad_code');
  });

  it('Dono continua precisando do app autenticador depois de redefinir', async () => {
    await linkEmail(owner, 'marcelo', 'marcelo@exemplo.com');
    const f = await forgot('marcelo', 'marcelo@exemplo.com');
    expect((await f.h.post('/api/auth/reset', { requestId: f.requestId, code: f.code, password: 'senha-nova-do-dono' })).status).toBe(200);
    const h = anon();
    expect((await h.post('/api/auth/login', { username: 'marcelo', password: 'senha-nova-do-dono' })).json).toEqual({ needTotp: true });
    expect((await h.get('/api/auth/me')).status).toBe(401);
    expect((await h.post('/api/auth/login', { username: 'marcelo', password: 'senha-nova-do-dono', code: totpCode(ownerTotp) })).json.ok).toBe(true);
    owner = h;
    const log = (await owner.get('/api/audit')).json;
    for (const action of ['auth.email_set', 'auth.email_removed', 'user.email_removed', 'auth.reset_requested', 'auth.reset_done']) expect(log.map((l: any) => l.action), action).toContain(action);
    expect(JSON.stringify(log)).not.toContain('@exemplo.com');
  });

  it('limita os pedidos: 5 por hora por conta digitada e um teto por dia que não denuncia a conta', async () => {
    const h = anon();
    for (let i = 0; i < 5; i++) expect((await h.post('/api/auth/forgot', { login: 'nao.existe' })).status).toBe(200);
    expect((await h.post('/api/auth/forgot', { login: 'nao.existe' })).status).toBe(429);
    const before = (await db().select().from(schema.emailCodes).where(eq(schema.emailCodes.userId, ids.duda))).filter((x) => x.purpose === 'reset').length;
    testOutbox.length = 0;
    for (let i = 0; i < CODES_PER_DAY - before + 2; i++) {
      resetAttempts();
      const r = await anon().post('/api/auth/forgot', { login: 'duda' });
      expect(r.status).toBe(200);
      expect(r.json.requestId).toBeTruthy();
    }
    await sleep(100);
    expect(testOutbox).toHaveLength(CODES_PER_DAY - before);
    // e quem dispara para muitas contas do mesmo lugar é barrado pelo IP
    const bot = new Http(srv.url, '198.51.100.7');
    const tries = [];
    for (let i = 0; i < 21; i++) tries.push((await bot.post('/api/auth/forgot', { login: `conta${i}` })).status);
    expect(tries.slice(0, 20).every((x) => x === 200)).toBe(true);
    expect(tries[20]).toBe(429);
  });
});

describe('envio de e-mail', () => {
  it('pela internet exige conexão criptografada; só servidor local pode ir sem', () => {
    const base = { port: 587, secure: false, user: 'u', pass: 'p', from: 'x@x.com' };
    expect(transportOptions({ ...base, host: 'smtp.gmail.com' }).requireTLS).toBe(true);
    expect(transportOptions({ ...base, host: '8.8.8.8' }).requireTLS).toBe(true);
    expect(transportOptions({ ...base, host: '10.exemplo.com' }).requireTLS).toBe(true);
    for (const host of ['127.0.0.1', 'localhost', 'mailpit', '::1', '172.18.0.5', '192.168.0.10', '10.0.0.2']) expect(isLocalMailHost(host), host).toBe(true);
  });

  it('só o Dono mexe no SMTP; sem SMTP, a recuperação avisa que está indisponível', async () => {
    const smtp = { host: 'smtp.invasor.com', port: 587, secure: false, user: 'u', pass: 'p', from: 'x@x.com' };
    expect((await admin.put('/api/admin/settings/smtp', smtp)).status).toBe(403);
    expect((await admin.get('/api/admin/settings')).status).toBe(200);
    setMailTestMode(false);
    try {
      expect((await anon().get('/api/version')).json.passwordRecovery).toBe(false);
      const r = await anon().post('/api/auth/forgot', { login: 'ana' });
      expect(r.json.error).toBe('email_off');
    } finally {
      setMailTestMode(true);
    }
  });

  it('mascara o endereço', () => {
    expect(maskEmail('marcelo@gmail.com')).toBe('ma•••••@gmail.com');
    expect(maskEmail('ab@x.com')).toBe('a•••••@x.com');
    expect(maskEmail('a@x.com')).toBe('a•••••@x.com');
  });
});
