// SPDX-License-Identifier: AGPL-3.0-only
// Limites de tentativas em memória (login, senha atual e pedidos de código por e-mail).

const entries = new Map<string, { n: number; first: number; window: number }>();

export const LOGIN_WINDOW = 15 * 60_000;
/** Falhas por usuário, somando todos os IPs, antes de bloquear por 15 min. */
export const USER_MAX_FAILURES = 25;

export function tooManyAttempts(key: string, max = 5): boolean {
  const f = entries.get(key);
  if (!f) return false;
  if (Date.now() - f.first > f.window) {
    entries.delete(key);
    return false;
  }
  return f.n >= max;
}

export function registerAttempt(key: string, window = LOGIN_WINDOW) {
  const f = entries.get(key);
  if (!f || Date.now() - f.first > f.window) entries.set(key, { n: 1, first: Date.now(), window });
  else f.n++;
  if (entries.size > 5000) for (const [k, v] of entries) if (Date.now() - v.first > v.window) entries.delete(k);
}

export function clearAttempts(key: string) {
  entries.delete(key);
}

/** Zera as falhas de login de um usuário (de qualquer IP), depois de ele provar quem é pelo e-mail. */
export function clearLoginAttempts(username: string) {
  for (const k of [...entries.keys()]) if (k === `*|${username}` || k.startsWith(`${username}|`)) entries.delete(k);
}

export function resetAttempts() {
  entries.clear();
}
