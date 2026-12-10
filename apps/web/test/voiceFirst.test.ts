// SPDX-License-Identifier: AGPL-3.0-only
// Voz primeiro: a tela compartilhada cede antes da voz (camadas, teto de banda e prioridade).
import { describe, expect, it } from 'vitest';
import { screenProfile } from '../src/office/screenProfile';

describe('compartilhamento de tela com a voz em primeiro lugar', () => {
  it('duas camadas de tamanho para o servidor mandar menos a quem tem internet fraca', () => {
    for (const res of ['1080', '1440'] as const) {
      for (const mode of ['text', 'motion'] as const) {
        const sp = screenProfile(res, mode);
        expect(sp.scalabilityMode).toBe('L2T3_KEY');
        // a voz sai com prioridade alta: a tela fica abaixo dela
        expect(sp.encoding.priority).toBe('medium');
      }
    }
  });

  it('nitidez: resolução cheia, 15 quadros e teto moderado; movimento: 30 quadros', () => {
    expect(screenProfile('1080', 'text')).toMatchObject({ width: 1920, height: 1080, fps: 15, degradation: 'maintain-resolution', encoding: { maxBitrate: 3_000_000, maxFramerate: 15 } });
    expect(screenProfile('1440', 'text')).toMatchObject({ width: 2560, height: 1440, fps: 15, encoding: { maxBitrate: 4_500_000 } });
    expect(screenProfile('1080', 'motion')).toMatchObject({ fps: 30, degradation: 'balanced', encoding: { maxBitrate: 4_500_000 } });
    expect(screenProfile('1440', 'motion').encoding.maxBitrate).toBe(6_000_000);
  });
});
