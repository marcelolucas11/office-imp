// SPDX-License-Identifier: AGPL-3.0-only
// E-mails da conta: código para confirmar o e-mail, código para redefinir a senha e avisos de mudança.
import { APP_NAME } from '@office-imp/shared';
import { CODE_TTL_MS, type CodePurpose } from './email-codes';
import { sendMail, type MailInput } from './mailer';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MINUTES = Math.round(CODE_TTL_MS / 60_000);

/** Corpo em texto e em HTML. `preview` é o trecho que aparece na notificação do celular (nunca o código). */
function mail(to: string, subject: string, preview: string, paragraphs: string[], code?: string): MailInput {
  const [first, ...rest] = paragraphs;
  const p = (text: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#33312c">${esc(text)}</p>`;
  return {
    to: [to],
    subject: `${subject} — ${APP_NAME}`,
    text: [first, ...(code ? [`Código: ${code}`] : []), ...rest].join('\n\n'),
    html: `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f4f2ec;padding:24px;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${esc(preview)}${'&#8199;&#65279;'.repeat(60)}</div>
<div style="max-width:460px;margin:0 auto;background:#ffffff;border-radius:12px;border-top:4px solid #d7b870;padding:28px">
<h1 style="margin:0 0 16px;font-size:19px;color:#0b0b0d">${esc(subject)}</h1>
${p(first)}
${code ? `<p style="margin:20px 0;padding:16px 0;background:#f4f2ec;border-radius:8px;text-align:center;font-size:32px;font-weight:bold;letter-spacing:8px;color:#0b0b0d">${code}</p>` : ''}
${rest.map(p).join('\n')}
</div></body></html>`,
    headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' },
  };
}

const NEVER_SHARE = 'Não passe este código para ninguém, nem para alguém que diga ser da administração. Nós nunca pedimos esse código.';

export async function sendCode(purpose: CodePurpose, to: string, username: string, code: string): Promise<void> {
  if (purpose === 'verify') {
    await sendMail(
      mail(to, 'Confirme o seu e-mail', `O código está dentro deste e-mail e vale por ${MINUTES} minutos.`, [
        `Use o código abaixo para confirmar este e-mail na conta "${username}". Ele vale por ${MINUTES} minutos e só funciona uma vez.`,
        NEVER_SHARE,
        'Se você não pediu isto, ignore este e-mail: nada muda sem o código.',
      ], code),
    );
    return;
  }
  await sendMail(
    mail(to, 'Código para redefinir a sua senha', `O código está dentro deste e-mail e vale por ${MINUTES} minutos.`, [
      `Pediram para redefinir a senha da conta "${username}". Se foi você, digite o código abaixo na mesma tela em que fez o pedido. Ele vale por ${MINUTES} minutos e só funciona uma vez.`,
      NEVER_SHARE,
      'Se não foi você, ignore este e-mail: a sua senha continua a mesma. Se isso se repetir, avise a administração.',
    ], code),
  );
}

/** Avisos de segurança: não podem travar a ação nem derrubar o servidor se o e-mail falhar. */
function notify(input: MailInput) {
  sendMail(input).catch((e) => console.error('[e-mail] aviso de segurança não enviado:', (e as Error).message));
}

export function notifyPasswordReset(to: string, username: string) {
  notify(
    mail(to, 'A sua senha foi redefinida', 'Se não foi você, avise a administração.', [
      `A senha da conta "${username}" acabou de ser redefinida com um código enviado a este e-mail. Todos os aparelhos que estavam conectados foram desconectados.`,
      'Se não foi você, avise a administração agora e troque também a senha deste e-mail.',
    ]),
  );
}

export function notifyEmailChanged(to: string, username: string, removed: boolean) {
  notify(
    mail(to, removed ? 'E-mail de recuperação removido' : 'E-mail de recuperação trocado', 'Se não foi você, avise a administração.', [
      removed ? `Este endereço deixou de ser o e-mail de recuperação da conta "${username}".` : `A conta "${username}" passou a usar outro e-mail de recuperação. Este endereço não recebe mais os códigos.`,
      'Se não foi você, avise a administração agora.',
    ]),
  );
}
