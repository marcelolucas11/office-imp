// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SOUND_SETTINGS } from '@office-imp/shared';
import { setSoundConfig, setSoundDnd, setSoundsOn, soundFor, soundGain } from '../src/office/sounds';

describe('sons de aviso no app', () => {
  beforeEach(() => {
    setSoundConfig(DEFAULT_SOUND_SETTINGS);
    setSoundDnd(false);
    setSoundsOn(true);
  });

  it('mão levantada toca por padrão; gente passando não', () => {
    expect(soundFor('hand')?.sound).toBe('bloop');
    expect(soundFor('join')).toBeNull();
  });

  it('segue o que a administração escolheu (tipo, volume e desligado)', () => {
    setSoundConfig({ master: 50, events: { hand: { on: true, sound: 'ding', volume: 80 }, wave: { on: false, sound: 'sino', volume: 70 } } });
    expect(soundFor('hand')).toEqual({ sound: 'ding', gain: soundGain(80, 50) });
    expect(soundFor('wave')).toBeNull();
    // o que não veio fica no padrão
    expect(soundFor('msgDm')?.sound).toBe(DEFAULT_SOUND_SETTINGS.events.msgDm.sound);
  });

  it('volume zero (do aviso ou geral) não toca', () => {
    setSoundConfig({ master: 100, events: { hand: { on: true, sound: 'bloop', volume: 0 } } });
    expect(soundFor('hand')).toBeNull();
    setSoundConfig({ master: 0 });
    expect(soundFor('wave')).toBeNull();
  });

  it('volume: 60% fica no nível dos sons antigos e o geral multiplica', () => {
    expect(soundGain(60, 100)).toBeCloseTo(1.02, 2);
    expect(soundGain(100, 50)).toBeCloseTo(0.85, 2);
    expect(soundGain(150, 100)).toBe(soundGain(100, 100));
  });

  it('em "Não incomodar" só tocam os avisos sobre você mesmo', () => {
    setSoundDnd(true);
    expect(soundFor('hand')).toBeNull();
    expect(soundFor('wave')).toBeNull();
    expect(soundFor('msgDm')).toBeNull();
    expect(soundFor('rec')).not.toBeNull();
    expect(soundFor('muted')).not.toBeNull();
  });

  it('quem desliga os sons nas Configurações não ouve nada', () => {
    setSoundsOn(false);
    expect(soundFor('hand')).toBeNull();
    expect(soundFor('rec')).toBeNull();
  });
});
