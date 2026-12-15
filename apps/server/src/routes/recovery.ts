// SPDX-License-Identifier: AGPL-3.0-only
// "Esqueci minha senha" e o e-mail de recuperação da própria conta.
import type { FastifyInstance } from 'fastify';
import { and, eq, ne } from 'drizzle-orm';
import { db, schema } from '../db';
import { notifyEmailChanged, notifyPasswordReset, sendCode } from '../lib/account-mails';
import { LOGIN_WINDOW, clearLoginAttempts, registerAttempt, tooManyAttempts } from '../lib/attempts';
import { audit } from '../lib/audit';
import { requireUser, type UserSubject } from '../lib/auth';
import { decrypt, encrypt, hashPassword, verifyPassword } from '../lib/crypto';
import { CODE_TTL_MS, cancelCodes, codeQuotaReached, consumeCode, hashEmail, issueCode, recoveryEmailOf, userEmail } from '../lib/email-codes';
import { HttpError, badRequest, conflict, forbidden } from '../lib/errors';
import { mailAvailable } from '../lib/mailer';
import { parse, z, zPassword } from '../lib/validate';
import { hub } from '../realtime/hub';

const zRequestId = z.string().min(20).max(100);
const zCode = z
  .string()
  .max(20)
  .transform((c) => c.replace(/\D/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'o código tem 6 números'));
const zEmail = z.string().trim().toLowerCase().max(254).email('e-mail inválido');

const HOUR = 3600_000;
const expiresInSeconds = CODE_TTL_MS / 1000;
const tooMany = (message: string) => new HttpError(429, 'too_many_attempts', message);
const badCode = () => badRequest('Código incorreto ou vencido. Confira o e-mail mais recente ou peça um código novo.', 'bad_code');
const mailOff = () => badRequest('O envio de e-mail ainda não foi configurado neste servidor. Fale com a administração.', 'email_off');

/** Ações sobre o e-mail pedem a senha: uma tela esquecida aberta não basta para tomar a conta. */
async function confirmPassword(u: UserSubject, password: string) {
  const key = `senha-atual|${u.id}`;
  if (tooManyAttempts(key)) throw tooMany('Muitas tentativas. Aguarde 15 minutos e tente de novo.');
  if (!(await verifyPassword(password, u.user.passwordHash))) {
    registerAttempt(key, LOGIN_WINDOW);
    throw forbidden('Senha incorreta.', 'bad_password');
  }
}

async function findByLogin(login: string) {
  const [user] = await db()
    .select()
    .from(schema.users)
    .where(login.includes('@') ? eq(schema.users.emailHash, hashEmail(login)) : eq(schema.users.username, login));
  return user ?? null;
}

export async function recoveryRoutes(app: FastifyInstance) {
  // ---- esqueci minha senha (sem login) ----

  /**
   * Pede o código. A resposta é sempre a mesma, exista ou não a conta e tenha ela e-mail ou não:
   * esta rota não pode servir para descobrir quem tem conta aqui.
   */
  app.post('/api/auth/forgot', { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } }, async (req) => {
    const { login } = parse(z.object({ login: z.string().trim().toLowerCase().min(1).max(254) }), req.body);
    if (!(await mailAvailable())) throw mailOff();
    const key = `esqueci|${login}`;
    if (tooManyAttempts(key)) throw tooMany('Muitos pedidos de código para esta conta. Aguarde uma hora e tente de novo, ou peça à administração para redefinir.');
    registerAttempt(key, HOUR);

    const user = await findByLogin(login);
    const email = user && userEmail(user);
    // a contagem roda sempre, para o tempo de resposta também ser o mesmo
    const overQuota = await codeQuotaReached('reset', user?.id ?? '-', email ?? login);
    const send = Boolean(user && email && !overQuota);
    const { requestId, code } = await issueCode('reset', send ? { userId: user!.id, email: email! } : null);
    if (send) {
      const who = { id: user!.id, name: user!.displayName };
      // depois da resposta: o tempo do envio também denunciaria que a conta existe
      setImmediate(() => {
        void audit(who, 'auth.reset_requested', { target: user!.username });
        sendCode('reset', email!, user!.username, code).catch((e) => {
          console.error('[e-mail] código de recuperação não enviado:', (e as Error).message);
          void audit(who, 'auth.email_failed', { target: user!.username });
        });
      });
    }
    return { requestId, expiresInSeconds };
  });

  app.post('/api/auth/reset', { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } }, async (req) => {
    const body = parse(z.object({ requestId: zRequestId, code: zCode, password: zPassword }), req.body);
    const row = await consumeCode('reset', body.requestId, body.code);
    if (!row) throw badCode();
    const [user] = await db().select().from(schema.users).where(eq(schema.users.id, row.userId!));
    // o e-mail mudou ou foi removido depois do pedido: o código antigo não vale mais
    const email = user && userEmail(user);
    if (!email || user.emailHash !== row.emailHash) throw badCode();

    await db().update(schema.users).set({ passwordHash: await hashPassword(body.password), mustChangePassword: false }).where(eq(schema.users.id, user.id));
    await cancelCodes(user.id);
    // quem estava com a senha antiga sai de todos os aparelhos. A pessoa entra de novo pela tela de
    // login, e Donos e Admins continuam precisando do app autenticador
    await db().delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
    hub.kick(user.id, 'password_reset');
    clearLoginAttempts(user.username);
    await audit({ id: user.id, name: user.displayName }, 'auth.reset_done', { target: user.username });
    notifyPasswordReset(email, user.username);
    return { ok: true, username: user.username };
  });

  // ---- e-mail de recuperação da própria conta (Configurações → Conta) ----

  app.post('/api/auth/email/begin', { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } }, async (req) => {
    const u = requireUser(req);
    const body = parse(z.object({ email: zEmail, password: z.string().max(200) }), req.body);
    await confirmPassword(u, body.password);
    if (!(await mailAvailable())) throw mailOff();
    if (userEmail(u.user) === body.email) throw badRequest('Este já é o seu e-mail de recuperação.', 'same_email');
    if (await codeQuotaReached('verify', u.id, body.email)) throw tooMany('Muitos códigos enviados hoje. Tente de novo amanhã.');
    const { requestId, code } = await issueCode('verify', { userId: u.id, email: body.email });
    try {
      await sendCode('verify', body.email, u.user.username, code);
    } catch (e) {
      console.error('[e-mail] código de confirmação não enviado:', (e as Error).message);
      await audit(u, 'auth.email_failed', { target: u.user.username });
      throw new HttpError(502, 'mail_failed', 'Não foi possível enviar o e-mail. Confira o endereço e tente de novo; se continuar, avise a administração.');
    }
    return { requestId, expiresInSeconds };
  });

  app.post('/api/auth/email/confirm', { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } }, async (req) => {
    const u = requireUser(req);
    const body = parse(z.object({ requestId: zRequestId, code: zCode }), req.body);
    const row = await consumeCode('verify', body.requestId, body.code, u.id);
    if (!row) throw badCode();
    // só quem provou que é dono do endereço fica sabendo que ele já está em outra conta
    const [taken] = await db().select({ id: schema.users.id }).from(schema.users).where(and(eq(schema.users.emailHash, row.emailHash!), ne(schema.users.id, u.id)));
    if (taken) throw conflict('Este e-mail já está ligado a outra conta. Use outro endereço.', 'email_taken');
    const email = decrypt(row.emailEnc!);
    const previous = userEmail(u.user);
    const set = { emailEnc: encrypt(email), emailHash: row.emailHash, emailVerifiedAt: Date.now() };
    await db().update(schema.users).set(set).where(eq(schema.users.id, u.id));
    await cancelCodes(u.id);
    await audit(u, 'auth.email_set', { target: u.user.username });
    if (previous) notifyEmailChanged(previous, u.user.username, false);
    return { recoveryEmail: recoveryEmailOf(set) };
  });

  app.post('/api/auth/email/remove', async (req) => {
    const u = requireUser(req);
    const body = parse(z.object({ password: z.string().max(200) }), req.body);
    await confirmPassword(u, body.password);
    await removeRecoveryEmail(u.user);
    await audit(u, 'auth.email_removed', { target: u.user.username });
    return { ok: true };
  });
}

/** Tira o e-mail da conta, cancela os códigos pendentes e avisa o endereço que saiu. */
export async function removeRecoveryEmail(user: typeof schema.users.$inferSelect) {
  const previous = userEmail(user);
  await db().update(schema.users).set({ emailEnc: null, emailHash: null, emailVerifiedAt: null }).where(eq(schema.users.id, user.id));
  await cancelCodes(user.id);
  if (previous) notifyEmailChanged(previous, user.username, true);
}
