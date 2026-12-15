// SPDX-License-Identifier: AGPL-3.0-only
import nodemailer from 'nodemailer';
import { getSmtp, type SmtpSettings } from './settings';

export interface MailInput {
  to: string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: { filename: string; content: string | Buffer }[];
  headers?: Record<string, string>;
}

/** Em testes, capture os e-mails em vez de enviar. */
export const testOutbox: MailInput[] = [];
let testMode = false;
export function setMailTestMode(on: boolean) {
  testMode = on;
  testOutbox.length = 0;
}

/** Servidor de e-mail na própria máquina ou na rede interna (ex.: um container ao lado). */
export function isLocalMailHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h.includes('.') && !h.includes(':')) return true;
  return h === '::1' || h.endsWith('.localhost') || /^(127|10)(\.\d{1,3}){3}$/.test(h) || /^192\.168(\.\d{1,3}){2}$/.test(h) || /^172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}$/.test(h);
}

export function transportOptions(s: SmtpSettings) {
  return {
    host: s.host,
    port: s.port,
    secure: s.secure,
    // pela internet só sai criptografado: sem isto, um ataque no meio do caminho tira o STARTTLS e lê
    // a senha do SMTP e os códigos de recuperação em texto puro
    requireTLS: !s.secure && !isLocalMailHost(s.host),
    auth: s.user ? { user: s.user, pass: s.pass } : undefined,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 60000,
  };
}

function transport(s: SmtpSettings) {
  return nodemailer.createTransport(transportOptions(s));
}

/** Há como enviar e-mail? (sem isso, "Esqueci minha senha" fica indisponível) */
export async function mailAvailable(): Promise<boolean> {
  return testMode || (await getSmtp()) !== null;
}

export async function sendMail(input: MailInput, smtp?: SmtpSettings | null): Promise<void> {
  if (testMode) {
    testOutbox.push(input);
    return;
  }
  const s = smtp ?? (await getSmtp());
  if (!s) throw new Error('SMTP não configurado.');
  await transport(s).sendMail({ from: s.from || s.user, to: input.to.join(', '), subject: input.subject, text: input.text, html: input.html, attachments: input.attachments, headers: input.headers });
}

export async function verifySmtp(s: SmtpSettings): Promise<void> {
  await transport(s).verify();
}
