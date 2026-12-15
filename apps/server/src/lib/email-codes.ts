// SPDX-License-Identifier: AGPL-3.0-only
// Códigos de 6 dígitos enviados por e-mail: confirmar o e-mail de recuperação e redefinir a senha.
//
// Para usar um código é preciso ter as duas metades ao mesmo tempo:
//  - o código, que sai daqui direto para o servidor de e-mail (nunca vai na resposta da API, no log,
//    na fila do Redis nem no banco, que só guarda o HMAC dele); e
//  - o `requestId`, que fica só no navegador que fez o pedido (no banco, só o hash).
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { config } from '../config';
import { db, schema } from '../db';
import { decrypt, encrypt, randomToken, sha256 } from './crypto';

export type CodePurpose = 'verify' | 'reset';
export type EmailCodeRow = typeof schema.emailCodes.$inferSelect;
type UserRow = typeof schema.users.$inferSelect;

export const CODE_TTL_MS = 10 * 60_000;
/** Erros permitidos por código. Depois disso ele morre, mesmo que o próximo palpite esteja certo. */
export const CODE_MAX_ATTEMPTS = 5;
/** Códigos por conta (e por endereço) em 24 h: no máximo 50 palpites por dia em 1 milhão de códigos. */
export const CODES_PER_DAY = 10;
const DAY = 24 * 3600_000;

const hmac = (text: string) => createHmac('sha256', config.appSecret).update(text).digest('hex');

export function hashEmail(email: string): string {
  return hmac(`email:${email.trim().toLowerCase()}`);
}

function hashCode(id: string, purpose: CodePurpose, code: string): string {
  return hmac(`codigo:${purpose}:${id}:${code}`);
}

/** E-mail confirmado da conta, ou null (sem e-mail, ou chave de criptografia trocada). */
export function userEmail(user: Pick<UserRow, 'emailEnc' | 'emailVerifiedAt'>): string | null {
  if (!user.emailEnc || !user.emailVerifiedAt) return null;
  try {
    return decrypt(user.emailEnc);
  } catch {
    return null;
  }
}

/** "marcelo@gmail.com" → "ma•••••@gmail.com": a tela pode estar sendo compartilhada. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return `${email.slice(0, Math.min(2, Math.max(1, at - 1)))}•••••${email.slice(at)}`;
}

export function recoveryEmailOf(user: Pick<UserRow, 'emailEnc' | 'emailVerifiedAt'>): { masked: string; verifiedAt: number } | null {
  const email = userEmail(user);
  return email ? { masked: maskEmail(email), verifiedAt: user.emailVerifiedAt! } : null;
}

async function issuedToday(where: { userId: string } | { emailHash: string }, purpose: CodePurpose): Promise<number> {
  const match = 'userId' in where ? eq(schema.emailCodes.userId, where.userId) : eq(schema.emailCodes.emailHash, where.emailHash);
  const [r] = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.emailCodes)
    .where(and(match, eq(schema.emailCodes.purpose, purpose), gt(schema.emailCodes.createdAt, Date.now() - DAY)));
  return r?.n ?? 0;
}

/** A conta ou o endereço já recebeu códigos demais nas últimas 24 h? */
export async function codeQuotaReached(purpose: CodePurpose, userId: string, email: string): Promise<boolean> {
  return (await issuedToday({ userId }, purpose)) >= CODES_PER_DAY || (await issuedToday({ emailHash: hashEmail(email) }, purpose)) >= CODES_PER_DAY;
}

/**
 * Cria um pedido. Sem `target` (conta inexistente ou sem e-mail) grava um pedido falso, que nunca
 * confere: quem está de fora não consegue distinguir um do outro.
 * O `code` devolvido só pode ir para o e-mail da pessoa.
 */
export async function issueCode(purpose: CodePurpose, target: { userId: string; email: string } | null): Promise<{ requestId: string; code: string }> {
  const requestId = randomToken(32);
  const id = sha256(requestId);
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const now = Date.now();
  await db()
    .insert(schema.emailCodes)
    .values({
      id,
      purpose,
      userId: target?.userId ?? null,
      emailEnc: target ? encrypt(target.email) : null,
      emailHash: target ? hashEmail(target.email) : null,
      codeHash: target ? hashCode(id, purpose, code) : hmac(randomToken(32)),
      createdAt: now,
      expiresAt: now + CODE_TTL_MS,
    });
  return { requestId, code };
}

/**
 * Confere e gasta um código. Cada chamada conta uma tentativa antes de comparar, numa única operação
 * no banco: palpites em paralelo não passam do limite, e o mesmo código não serve duas vezes.
 */
export async function consumeCode(purpose: CodePurpose, requestId: string, code: string, userId?: string): Promise<EmailCodeRow | null> {
  const t = schema.emailCodes;
  const id = sha256(requestId);
  const live = and(eq(t.id, id), eq(t.purpose, purpose), isNull(t.usedAt), gt(t.expiresAt, Date.now()), userId ? eq(t.userId, userId) : undefined);
  const [row] = await db()
    .update(t)
    .set({ attempts: sql`${t.attempts} + 1` })
    .where(and(live, lt(t.attempts, CODE_MAX_ATTEMPTS)))
    .returning();
  if (!row) return null;
  const given = Buffer.from(hashCode(id, purpose, code), 'hex');
  if (!timingSafeEqual(given, Buffer.from(row.codeHash, 'hex')) || !row.userId) return null;
  const [used] = await db().update(t).set({ usedAt: Date.now() }).where(and(eq(t.id, id), isNull(t.usedAt))).returning();
  return used ?? null;
}

/** Cancela os códigos ainda válidos de uma conta (senha ou e-mail mudou). Eles seguem contando no limite diário. */
export async function cancelCodes(userId: string): Promise<void> {
  await db()
    .update(schema.emailCodes)
    .set({ usedAt: Date.now() })
    .where(and(eq(schema.emailCodes.userId, userId), isNull(schema.emailCodes.usedAt)));
}

export async function purgeEmailCodes(): Promise<void> {
  await db().delete(schema.emailCodes).where(lt(schema.emailCodes.createdAt, Date.now() - 2 * DAY));
}
