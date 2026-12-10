// SPDX-License-Identifier: AGPL-3.0-only
// Perfil de envio da tela compartilhada (separado do av.ts para ser testável sem navegador).

export type ScreenRes = '1080' | '1440';
export type ScreenFor = 'text' | 'motion';

/**
 * Como a tela é enviada. Regra (10/12/2026): a voz vem antes de tudo; a tela pode perder qualidade
 * para quem está com a internet fraca, desde que a voz de todos siga limpa.
 *  - VP9 com duas camadas de tamanho (L2T3_KEY): a imagem cheia e uma com metade da resolução, cada
 *    uma com três níveis de quadros por segundo. Quem tem internet boa e vê a tela grande recebe a
 *    cheia, nítida; para quem não aguenta, o servidor manda a metade ou menos quadros (e, em último
 *    caso, pausa a tela só para essa pessoa) em vez de mandar o que travaria a voz dela. Antes era uma
 *    camada só (L1T3) e a mesma tela pesada ia para todos;
 *  - 'maintain-resolution' no modo nitidez: quem compartilha nunca reduz a resolução, só os quadros;
 *    o VP9 tem modo próprio para conteúdo de tela (texto e bordas finas);
 *  - prioridade média: na internet de quem compartilha a tela vem antes da câmera, mas depois da voz
 *    (o microfone sai com prioridade alta);
 *  - teto de banda moderado e 15 quadros no modo nitidez: texto e planilha não precisam de mais;
 *  - captura limitada por largura e altura máximas: mantém a proporção da tela (sem esticar).
 */
export function screenProfile(res: ScreenRes, mode: ScreenFor) {
  const [width, height] = res === '1440' ? [2560, 1440] : [1920, 1080];
  const fps = mode === 'text' ? 15 : 30;
  // teto das duas camadas juntas, não consumo: com a tela parada o VP9 usa uma fração disso
  const maxBitrate = res === '1440' ? (mode === 'text' ? 4_500_000 : 6_000_000) : mode === 'text' ? 3_000_000 : 4_500_000;
  return {
    width,
    height,
    fps,
    scalabilityMode: 'L2T3_KEY' as const,
    contentHint: (mode === 'text' ? 'text' : 'motion') as 'text' | 'motion',
    degradation: (mode === 'text' ? 'maintain-resolution' : 'balanced') as RTCDegradationPreference,
    encoding: { maxBitrate, maxFramerate: fps, priority: 'medium' as RTCPriorityType },
  };
}
