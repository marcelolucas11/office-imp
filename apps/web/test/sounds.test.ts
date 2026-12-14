// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SOUND_SETTINGS, SOUND_STYLES } from '@office-imp/shared';
import { STYLE_GROUP_IDS, STYLE_IDS } from '../src/office/sound-styles';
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
    setSoundConfig({ v: 2, master: 50, events: { hand: { on: true, sound: 'ding', volume: 80 }, wave: { on: false, sound: 'sino', volume: 70 } } });
    expect(soundFor('hand')).toEqual({ sound: 'ding', gain: soundGain(80, 50) });
    expect(soundFor('wave')).toBeNull();
    // o que não veio fica no padrão
    expect(soundFor('msgDm')?.sound).toBe(DEFAULT_SOUND_SETTINGS.events.msgDm.sound);
  });

  it('volume zero (do aviso ou geral) não toca', () => {
    setSoundConfig({ v: 2, master: 100, events: { hand: { on: true, sound: 'bloop', volume: 0 } } });
    expect(soundFor('hand')).toBeNull();
    setSoundConfig({ v: 2, master: 0 });
    expect(soundFor('wave')).toBeNull();
  });

  it('volume: o geral em 25% é o nível da 1.18 e em 100% fica 4× mais alto', () => {
    expect(soundGain(60, 25)).toBeCloseTo(1.02, 2);
    expect(soundGain(60, 100)).toBeCloseTo(4 * soundGain(60, 25), 5);
    expect(soundGain(100, 100)).toBeCloseTo(6.8, 5);
    expect(soundGain(150, 140)).toBe(soundGain(100, 100));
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

  it('todo tipo de som tem desenho e aparece em um só grupo da lista', () => {
    expect([...STYLE_IDS].sort()).toEqual([...SOUND_STYLES].sort());
    const listed = Object.values(STYLE_GROUP_IDS).flat();
    expect([...listed].sort()).toEqual([...SOUND_STYLES].sort());
    expect(new Set(listed).size).toBe(listed.length);
  });
});
